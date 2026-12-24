import { jest } from '@jest/globals';
import { ConflictException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { DomainEvent } from '../events/domain-events.js';
import { currentOrigin } from '../events/change-origin.js';
import { EventBus } from '../events/event-bus.js';
import type { JobsService } from '../jobs/jobs.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RunLog } from '../runs/run-log.js';
import type { RoutePlanner } from './route-planner.js';
import { SimulatorService } from './simulator.service.js';

const BASE = { lat: 38, lng: -122 };
const FAR = { lat: 38.5, lng: -122 };

function fakes() {
  const technician = {
    id: 't1',
    companyId: 'c1',
    status: 'AVAILABLE',
    trades: ['PLUMBING'],
    lat: null as number | null,
    lng: null as number | null,
    baseLat: BASE.lat,
    baseLng: BASE.lng,
  };
  const job = {
    id: 'j1',
    companyId: 'c1',
    technicianId: 't1' as string | null,
    reference: 'FW-1',
    trade: 'PLUMBING',
    status: 'ASSIGNED',
    lat: FAR.lat,
    lng: FAR.lng,
    durationMinutes: 60,
    scheduledStart: null as Date | null,
  };
  const write = () => Promise.resolve({ count: 1 });
  const db = {
    company: {
      findMany: jest.fn(() => Promise.resolve([{ id: 'c1' }])),
      deleteMany: jest.fn(write),
      createMany: jest.fn(write),
    },
    technician: {
      findMany: jest.fn(() => Promise.resolve([{ ...technician }])),
      updateMany: jest.fn(
        (args: {
          where: { status: string };
          data: { lat: number; lng: number };
        }) => {
          if (args.where.status !== technician.status) {
            return Promise.resolve({ count: 0 });
          }
          Object.assign(technician, args.data);
          return Promise.resolve({ count: 1 });
        },
      ),
      deleteMany: jest.fn(write),
      createMany: jest.fn(write),
    },
    job: {
      findMany: jest.fn(() =>
        Promise.resolve(job.status === 'CANCELLED' ? [] : [{ ...job }]),
      ),
      deleteMany: jest.fn(write),
      createMany: jest.fn(write),
    },
    $transaction: jest.fn((all: Promise<unknown>[]) => Promise.all(all)),
  };
  const changeStatus = jest.fn(
    (_company: string, _id: string, status: string): Promise<unknown> => {
      job.status = status;
      technician.status = status === 'EN_ROUTE' ? 'EN_ROUTE' : 'ON_JOB';
      return Promise.resolve({});
    },
  );
  const assign = jest.fn(
    (_company: string, _id: string, technicianId: string): Promise<unknown> => {
      Object.assign(job, { status: 'ASSIGNED', technicianId });
      return Promise.resolve({});
    },
  );
  const route = jest.fn<RoutePlanner['route']>((from, to) =>
    Promise.resolve([from, to]),
  );
  const record = jest.fn<RunLog['record']>();
  return { technician, job, db, assign, changeStatus, route, record };
}

describe('SimulatorService', () => {
  let world: ReturnType<typeof fakes>;
  let events: DomainEvent[];
  let bus: EventBus;
  let service: SimulatorService;
  let errors: ReturnType<typeof jest.spyOn>;

  const create = (enabled = true, speed = 30) => {
    const env: Partial<Env> = {
      SIMULATOR_ENABLED: enabled,
      SIMULATOR_SPEED: speed,
      SIMULATOR_TICK_MS: 1000,
    };
    return new SimulatorService(
      {
        get: (key: keyof Env) => env[key],
      } as unknown as ConfigService<Env, true>,
      world.db as unknown as PrismaService,
      {
        assign: world.assign,
        changeStatus: world.changeStatus,
      } as unknown as JobsService,
      bus,
      { route: world.route },
      { record: world.record } as unknown as RunLog,
    );
  };

  const ticks = (count: number) => jest.advanceTimersByTimeAsync(count * 1000);
  const positions = () =>
    events.filter((e) => e.type === 'technician.position');

  beforeEach(() => {
    jest.useFakeTimers();
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
    world = fakes();
    bus = new EventBus();
    events = [];
    bus.subscribe((e) => void events.push(e));
    service = create();
  });

  afterEach(async () => {
    await service.onModuleDestroy();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does nothing at all when disabled', async () => {
    service = create(false);
    service.onApplicationBootstrap();
    expect(jest.getTimerCount()).toBe(0);
    await ticks(5);
    expect(world.db.company.findMany).not.toHaveBeenCalled();
  });

  it('starts the job, then stores and publishes rounded positions', async () => {
    service.onApplicationBootstrap();
    await ticks(3);
    expect(world.changeStatus).toHaveBeenCalledWith('c1', 'j1', 'EN_ROUTE');
    const sent = positions();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      companyId: 'c1',
      technician: { id: 't1', status: 'EN_ROUTE', lng: -122 },
    });
    const { lat } = sent[1]!.technician;
    expect(lat).toBe(Number(lat.toFixed(5)));
    expect(lat).toBeGreaterThan(sent[0]!.technician.lat);
    expect(world.db.technician.updateMany).toHaveBeenLastCalledWith({
      where: { id: 't1', companyId: 'c1', status: 'EN_ROUTE' },
      data: expect.objectContaining({ lat }),
    });
  });

  it('assigns an unassigned job through the job rules, then starts', async () => {
    Object.assign(world.job, { status: 'UNASSIGNED', technicianId: null });
    service.onApplicationBootstrap();
    await ticks(3);
    expect(world.assign).toHaveBeenCalledWith('c1', 'j1', 't1', {
      onlyIfUnassigned: true,
    });
    expect(world.changeStatus).toHaveBeenCalledWith('c1', 'j1', 'EN_ROUTE');
  });

  it('leaves a job booked for a later day where it is', async () => {
    world.job.scheduledStart = new Date(Date.now() + 2 * 86_400_000);
    service.onApplicationBootstrap();
    await ticks(3);
    expect(world.changeStatus).not.toHaveBeenCalled();
  });

  // Assigning does not look at the technician's status, so the simulator has to.
  it('gives no job to a technician just set off duty', async () => {
    Object.assign(world.job, { status: 'UNASSIGNED', technicianId: null });
    // Slow enough that the start pause is not over after the first tick.
    service = create(true, 10);
    service.onApplicationBootstrap();
    await ticks(1);
    world.technician.status = 'OFF_DUTY';
    bus.publish({
      type: 'technician.status_changed',
      companyId: 'c1',
      technician: { id: 't1', status: 'OFF_DUTY' },
      at: new Date().toISOString(),
    });
    await ticks(5);
    expect(world.assign).not.toHaveBeenCalled();
  });

  it('reads again when somebody else took the job', async () => {
    Object.assign(world.job, { status: 'UNASSIGNED', technicianId: null });
    world.assign.mockImplementationOnce(() => {
      world.job.status = 'CANCELLED';
      return Promise.reject(new ConflictException('taken'));
    });
    service.onApplicationBootstrap();
    await ticks(10);
    expect(world.assign).toHaveBeenCalledTimes(1);
    expect(world.changeStatus).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('makes its changes as the simulator', async () => {
    const origins: string[] = [];
    world.changeStatus.mockImplementation(async () => {
      origins.push(currentOrigin());
    });
    service.onApplicationBootstrap();
    await ticks(5);
    expect(origins.length).toBeGreaterThan(0);
    expect(new Set(origins)).toEqual(new Set(['simulator']));
  });

  it.each([
    ['throws', () => Promise.reject(new Error('no route'))],
    ['returns one point', () => Promise.resolve([BASE])],
  ])(
    'drives straight when the route planner %s',
    async (_label, broken: () => Promise<(typeof BASE)[]>) => {
      world.route.mockImplementation(broken);
      service.onApplicationBootstrap();
      await ticks(3);
      expect(positions()).toHaveLength(2);
    },
  );

  it('reloads after a conflict, and does not log it', async () => {
    world.changeStatus.mockImplementationOnce(() => {
      world.job.status = 'CANCELLED';
      return Promise.reject(new ConflictException('changed'));
    });
    service.onApplicationBootstrap();
    await ticks(10);
    expect(world.changeStatus).toHaveBeenCalledTimes(1);
    expect(positions()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it('publishes no position once the technician is no longer driving', async () => {
    service.onApplicationBootstrap();
    await ticks(3);
    const before = positions().length;
    world.job.status = 'CANCELLED';
    world.technician.status = 'AVAILABLE';
    await ticks(5);
    expect(positions()).toHaveLength(before);
  });

  it('reloads when a job changes elsewhere', async () => {
    world.job.status = 'CANCELLED';
    service.onApplicationBootstrap();
    await ticks(1);
    world.job.status = 'ASSIGNED';
    bus.publish({
      type: 'job.status_changed',
      origin: 'api',
      companyId: 'c1',
      job: {
        id: 'j1',
        reference: 'FW-1',
        status: 'ASSIGNED',
        technicianId: 't1',
      },
      at: new Date().toISOString(),
    });
    await ticks(2);
    expect(world.changeStatus).toHaveBeenCalledWith('c1', 'j1', 'EN_ROUTE');
  });

  it('logs an unexpected error once per kind and carries on', async () => {
    world.changeStatus.mockImplementation(() =>
      Promise.reject(new TypeError('boom')),
    );
    service.onApplicationBootstrap();
    await ticks(10);
    expect(world.changeStatus.mock.calls.length).toBeGreaterThan(3);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('survives an unreachable database', async () => {
    world.db.company.findMany.mockRejectedValueOnce(new Error('down'));
    service.onApplicationBootstrap();
    await ticks(3);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(world.changeStatus).toHaveBeenCalled();
  });

  it('reseeds and tells every company once the work is done', async () => {
    world.job.status = 'CANCELLED';
    service.onApplicationBootstrap();
    await ticks(2);
    expect(world.db.$transaction).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      { type: 'tracking.reset', companyId: 'c1', at: expect.any(String) },
    ]);
    expect(world.record).toHaveBeenCalledWith(
      'prisma-postgres',
      expect.objectContaining({
        input: 'seed',
        output: '1 companies, 1 technicians, 1 jobs',
        ok: true,
      }),
    );
  });

  it('waits for slow routes side by side, not one after another', async () => {
    const ids = ['t1', 't2', 't3'];
    // Also what the fake position write compares with.
    world.technician.status = 'EN_ROUTE';
    world.db.technician.findMany.mockImplementation(() =>
      Promise.resolve(ids.map((id) => ({ ...world.technician, id }))),
    );
    world.db.job.findMany.mockImplementation(() =>
      Promise.resolve(
        ids.map((id) => ({
          ...world.job,
          id: `j-${id}`,
          technicianId: id,
          status: 'EN_ROUTE',
        })),
      ),
    );
    world.route.mockImplementation(
      (from, to) =>
        new Promise((resolve) => setTimeout(() => resolve([from, to]), 2000)),
    );
    service.onApplicationBootstrap();
    // The tick starts after 1 s and has all three under way at once.
    await ticks(1);
    expect(world.route).toHaveBeenCalledTimes(3);
    await ticks(3);
    expect(
      positions().map(
        (e) => e.type === 'technician.position' && e.technician.id,
      ),
    ).toEqual(expect.arrayContaining(ids));
  });

  it('skips a tick while one runs, and waits for it on shutdown', async () => {
    let release = () => {};
    world.changeStatus.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    service.onApplicationBootstrap();
    await ticks(5);
    expect(world.db.company.findMany).toHaveBeenCalledTimes(1);
    expect(world.changeStatus).toHaveBeenCalledTimes(1);

    let stopped = false;
    const stopping = service.onModuleDestroy().then(() => (stopped = true));
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(0);
    expect(stopped).toBe(false);
    release();
    await stopping;
  });

  // A job's coordinates can be changed without any event.
  it('reads again after a while, and drives to where the job is now', async () => {
    service.onApplicationBootstrap();
    await ticks(3);
    const moved = { lat: 38.02, lng: -122 };
    Object.assign(world.job, moved);
    await ticks(12);
    expect(world.changeStatus).toHaveBeenCalledWith('c1', 'j1', 'IN_PROGRESS');
    expect(positions().at(-1)!.technician).toMatchObject(moved);
  });

  it('starts a round over after ten minutes, whatever is left', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    // A job on the far side of the world.
    Object.assign(world.job, { lat: -38, lng: 58 });
    const resets = () => events.filter((e) => e.type === 'tracking.reset');
    service.onApplicationBootstrap();
    await ticks(599);
    expect(resets()).toEqual([]);
    await ticks(2);
    expect(resets()).toHaveLength(1);
    expect(log).toHaveBeenCalledTimes(1);
    // The ten minutes start again.
    await ticks(590);
    expect(resets()).toHaveLength(1);
    await ticks(15);
    expect(resets()).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
  });

  it('does not jump after the process was paused', async () => {
    service.onApplicationBootstrap();
    await ticks(2);
    const before = positions().at(-1)!.technician.lat;
    // Short of the time a round may take.
    jest.setSystemTime(Date.now() + 300_000);
    // The monotonic clock of the fake timers only moves when advanced.
    const now = performance.now();
    jest.spyOn(performance, 'now').mockReturnValue(now + 300_000);
    await ticks(1);
    const meters = (positions().at(-1)!.technician.lat - before) * 111_195;
    // Five ticks of 30 s at 40 km/h.
    expect(meters).toBeLessThan(1700);
    expect(meters).toBeGreaterThan(1600);
  });
});
