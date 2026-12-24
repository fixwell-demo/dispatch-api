// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { JOB_IDS, TECHNICIAN_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';
import { connectSocket, nextEvent } from './helpers/socket.js';
import { signToken } from './helpers/tokens.js';

interface PositionEvent {
  technician: { id: string; status: string; lat: number; lng: number };
}
interface JobEvent {
  job: { id: string; status: string };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const { applianceRepairer } = TECHNICIAN_IDS.fixwell;
// FW-1010, the repairer's only open job.
const LONG_TRIP = '0193f000-0000-7000-8002-000000001010';
// FW-1007, the cleaner's job in progress.
const LONG_WORK = '0193f000-0000-7000-8002-000000001007';

describe('technician simulator', () => {
  const names = [
    'SIMULATOR_ENABLED',
    'SIMULATOR_SPEED',
    'SIMULATOR_TICK_MS',
  ] as const;
  const previous = names.map((name) => [name, process.env[name]] as const);
  // Its own client: the app's one is gone once the app is closed.
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env['DATABASE_URL'] }),
  });
  let app: NestExpressApplication | undefined;
  let socket: Socket | undefined;
  let errors: ReturnType<typeof jest.spyOn>;

  beforeAll(() => {
    process.env['SIMULATOR_ENABLED'] = 'true';
    process.env['SIMULATOR_SPEED'] = '600';
    process.env['SIMULATOR_TICK_MS'] = '200';
  });

  afterAll(async () => {
    for (const [name, value] of previous) process.env[name] = value;
    await seed(prisma);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await seed(prisma);
    // Far enough to be on the way for several ticks.
    await prisma.job.update({
      where: { id: LONG_TRIP },
      data: { lat: 38.4 },
    });
    // The longest work there can be, so that no new round starts mid-test.
    await prisma.job.update({
      where: { id: LONG_WORK },
      data: { durationMinutes: 480 },
    });
    errors = jest.spyOn(Logger.prototype, 'error');
  });

  afterEach(async () => {
    socket?.disconnect();
    socket = undefined;
    await app?.close();
    app = undefined;
    expect(errors).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  async function start() {
    ({ app } = await createTestApp());
    socket = await connectSocket(app, {
      token: await signToken({ company: 'fixwell' }),
    });
    return { app, socket };
  }

  /** Events of this name until one matches; fails after `timeoutMs`. */
  async function eventWhere<T>(
    name: string,
    matches: (event: T) => boolean,
    timeoutMs = 5000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const event = await nextEvent<T>(socket!, name, deadline - Date.now());
      if (matches(event)) return event;
    }
  }

  const positionOfRepairer = () =>
    eventWhere<PositionEvent>(
      'technician.position',
      (e) => e.technician.id === applianceRepairer,
    );

  /** Technicians whose status and started jobs disagree, at one instant. */
  async function broken(): Promise<string[]> {
    const [technicians, jobs] = await prisma.$transaction(
      [
        prisma.technician.findMany(),
        prisma.job.findMany({
          where: { status: { in: ['EN_ROUTE', 'IN_PROGRESS'] } },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return technicians.flatMap(({ id, name, status }) => {
      const started = jobs.filter((job) => job.technicianId === id);
      const expected =
        started[0]?.status === 'EN_ROUTE'
          ? 'EN_ROUTE'
          : started[0]?.status === 'IN_PROGRESS'
            ? 'ON_JOB'
            : null;
      const fine =
        expected === null
          ? status === 'AVAILABLE' || status === 'OFF_DUTY'
          : started.length === 1 && status === expected;
      return fine ? [] : [`${name}: ${status}, ${started.length} started`];
    });
  }

  it('moves technicians and works through their jobs by the rules', async () => {
    await start();
    const first = await positionOfRepairer();
    const second = await positionOfRepairer();
    expect(second.technician.lat).toBeGreaterThan(first.technician.lat);
    await eventWhere<JobEvent>(
      'job.status_changed',
      (e) => e.job.status === 'IN_PROGRESS',
    );
    for (let i = 0; i < 10; i++) {
      await expect(broken()).resolves.toEqual([]);
      await pause(300);
    }
    // The shortest work lasts 6 s at this speed.
    await eventWhere<JobEvent>(
      'job.status_changed',
      (e) => e.job.status === 'COMPLETED',
      12_000,
    );
    await expect(broken()).resolves.toEqual([]);
  }, 30_000);

  it('dispatches unassigned work to a technician of the trade', async () => {
    const unassigned = await prisma.job.findMany({
      where: { status: 'UNASSIGNED', company: { slug: 'fixwell' } },
    });
    const ids = new Set(unassigned.map((job) => job.id));
    await start();
    const { job } = await eventWhere<JobEvent>(
      'job.status_changed',
      (e) => e.job.status === 'ASSIGNED' && ids.has(e.job.id),
      15_000,
    );
    await eventWhere<JobEvent>(
      'job.status_changed',
      (e) => e.job.id === job.id && e.job.status === 'EN_ROUTE',
    );
    const row = await prisma.job.findUniqueOrThrow({
      where: { id: job.id },
      include: { technician: true },
    });
    expect(row.technician?.trades).toContain(row.trade);
    for (let i = 0; i < 5; i++) {
      await expect(broken()).resolves.toEqual([]);
      await pause(300);
    }
  }, 30_000);

  it('drives to where a job has been moved', async () => {
    // Much too far to arrive at before the move is noticed.
    await prisma.job.update({ where: { id: LONG_TRIP }, data: { lat: 48 } });
    const { app } = await start();
    const { technician } = await positionOfRepairer();
    const moved = { lat: technician.lat + 0.01, lng: technician.lng };
    await request(app.getHttpServer())
      .patch(`/jobs/${LONG_TRIP}`)
      .set(await asCompany('fixwell'))
      .send(moved)
      .expect(200);
    await eventWhere<JobEvent>(
      'job.status_changed',
      (e) => e.job.id === LONG_TRIP && e.job.status === 'IN_PROGRESS',
      15_000,
    );
    const row = await prisma.technician.findUniqueOrThrow({
      where: { id: applianceRepairer },
    });
    expect(row.lat).toBeCloseTo(moved.lat, 4);
    expect(row.lng).toBeCloseTo(moved.lng, 4);
  }, 30_000);

  it('survives the cancellation of a job being driven to', async () => {
    // So that the freed technician has nothing else to set off to.
    await prisma.job.updateMany({
      where: { status: 'UNASSIGNED', trade: 'APPLIANCE_REPAIR' },
      data: { status: 'CANCELLED' },
    });
    const { app } = await start();
    await positionOfRepairer();
    await request(app.getHttpServer())
      .post(`/jobs/${LONG_TRIP}/status`)
      .set(await asCompany('fixwell'))
      .send({ status: 'CANCELLED' })
      .expect(200);
    await pause(600);
    const repairer = () =>
      prisma.technician.findUniqueOrThrow({
        where: { id: applianceRepairer },
      });
    const before = await repairer();
    expect(before.status).toBe('AVAILABLE');
    await pause(600);
    await expect(repairer()).resolves.toEqual(before);
    await expect(broken()).resolves.toEqual([]);
    // Still running: somebody else's job moves on.
    await eventWhere('job.status_changed', () => true);
  }, 20_000);

  it('reseeds when everything is done, and starts again', async () => {
    await prisma.job.updateMany({
      where: { status: { not: 'COMPLETED' } },
      data: { status: 'CANCELLED' },
    });
    await prisma.technician.updateMany({
      where: { status: { in: ['EN_ROUTE', 'ON_JOB'] } },
      data: { status: 'AVAILABLE' },
    });
    await start();
    await eventWhere('tracking.reset', () => true);
    await expect(
      prisma.job.findUniqueOrThrow({
        where: { id: JOB_IDS.fixwell.assigned },
      }),
    ).resolves.toMatchObject({ status: 'ASSIGNED' });
    await eventWhere('technician.position', () => true);
  }, 20_000);

  it('changes nothing after the app has closed', async () => {
    const { app: running } = await start();
    await positionOfRepairer();
    await running.close();
    app = undefined;
    const rows = () => prisma.technician.findMany({ orderBy: { id: 'asc' } });
    const before = await rows();
    await pause(600);
    await expect(rows()).resolves.toEqual(before);
  });
});
