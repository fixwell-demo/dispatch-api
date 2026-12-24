import { FIXWELL_ID, JOBS, TECHNICIANS } from '../seed/data.js';
import { validateEnv } from '../config/env.js';
import { StraightLineRoutePlanner } from './route-planner.js';
import {
  type Action,
  createState,
  type SimJobInput,
  type SimState,
  type SimTechnicianInput,
  step,
  withRoute,
  WORK_TIME_COMPRESSION,
} from './simulation.js';

const KM = 1000 / 111_195;
const BASE = { lat: 38, lng: -122 };
const TWO_KM = { lat: 38 + 2 * KM, lng: -122 };

const technician = (
  over: Partial<SimTechnicianInput> = {},
): SimTechnicianInput => ({
  id: 't1',
  companyId: 'c1',
  status: 'AVAILABLE',
  trades: ['PLUMBING'],
  position: BASE,
  ...over,
});

const job = (over: Partial<SimJobInput> = {}): SimJobInput => ({
  id: 'j1',
  companyId: 'c1',
  technicianId: 't1',
  reference: 'FW-1',
  trade: 'PLUMBING',
  status: 'ASSIGNED',
  destination: TWO_KM,
  // 120 simulated seconds of work, at the compression of 25.
  durationMinutes: 50,
  scheduledStart: 1000,
  ...over,
});

type Timed = Action & { time: number };

/** Steps one second at a time, giving each new trip a straight route. */
function run(initial: SimState, seconds: number, from = 0) {
  let state = initial;
  const log: Timed[] = [];
  for (let time = from + 1; time <= from + seconds; time++) {
    const result = step(state, 1);
    state = result.state;
    log.push(...result.actions.map((action) => ({ ...action, time })));
    for (const t of state.technicians) {
      if (t.activity.kind === 'travelling' && t.activity.path === null) {
        const { jobId } = t.activity;
        const to = state.jobs.find((j) => j.id === jobId)?.destination;
        if (to) state = withRoute(state, t.id, [t.position, to]);
      }
    }
  }
  return { state, log };
}

const changes = (log: Timed[]) => log.filter((a) => a.type !== 'move');

describe('simulation', () => {
  it('starts after a pause, drives 2 km in 180 s, works, completes', () => {
    const { log } = run(createState([technician()], [job()]), 400);
    expect(changes(log).slice(0, 3)).toMatchObject([
      { type: 'start', time: 20, jobId: 'j1', companyId: 'c1' },
      { type: 'arrive', time: 200, jobId: 'j1' },
      { type: 'complete', time: 320, jobId: 'j1' },
    ]);
    const moves = log.filter((a) => a.type === 'move');
    expect(moves).toHaveLength(180);
    expect(moves.at(-1)).toMatchObject({ time: 200, position: TWO_KM });
    expect(moves[89]?.type === 'move' && moves[89].position.lat).toBeCloseTo(
      38 + KM,
      6,
    );
  });

  it('waits for a route before moving', () => {
    let state = createState([technician()], [job()]);
    state = step(state, 20).state;
    expect(step(state, 100).actions).toEqual([]);
  });

  it('takes jobs by scheduled start, then reference, unscheduled last', () => {
    const jobs = [
      job({ id: 'none', reference: 'FW-0', scheduledStart: null }),
      job({ id: 'late', reference: 'FW-1', scheduledStart: 2000 }),
      job({ id: 'second', reference: 'FW-3', scheduledStart: 1000 }),
      job({ id: 'first', reference: 'FW-2', scheduledStart: 1000 }),
    ];
    const { log } = run(createState([technician()], jobs), 2000);
    expect(
      changes(log).flatMap((a) => (a.type === 'start' ? [a.jobId] : [])),
    ).toEqual(['first', 'second', 'late', 'none']);
  });

  it('gives each job to its own technician only', () => {
    const state = createState(
      [technician(), technician({ id: 't2' })],
      [job(), job({ id: 'j2', technicianId: 't2', reference: 'FW-2' })],
    );
    const starts = changes(run(state, 20).log);
    expect(starts).toMatchObject([
      { technicianId: 't1', jobId: 'j1' },
      { technicianId: 't2', jobId: 'j2' },
    ]);
  });

  it.each([
    ['off duty', technician({ status: 'OFF_DUTY' })],
    ['without the trade', technician({ trades: ['CLEANING'] })],
  ])('never starts a technician %s, and is not held up', (_label, who) => {
    const { log } = run(createState([who], [job()]), 100);
    expect(log).toEqual([{ type: 'reset', time: 60 }]);
  });

  it('adopts a technician already on the way', () => {
    const halfway = { lat: 38 + KM, lng: -122 };
    const state = createState(
      [technician({ status: 'EN_ROUTE', position: halfway })],
      [job({ status: 'EN_ROUTE' })],
    );
    const routed = withRoute(state, 't1', [halfway, TWO_KM]);
    expect(changes(run(routed, 95).log)).toMatchObject([
      { type: 'arrive', time: 90 },
    ]);
  });

  it('counts the whole duration for a technician already on a job', () => {
    const state = createState(
      [technician({ status: 'ON_JOB' })],
      [job({ status: 'IN_PROGRESS' })],
    );
    expect(changes(run(state, 120).log)).toMatchObject([
      { type: 'complete', time: 120 },
    ]);
  });

  it('shortens the time on site, not the travel', () => {
    expect(WORK_TIME_COMPRESSION).toBe(25);
    const { log } = run(
      createState([technician()], [job({ durationMinutes: 45 })]),
      500,
    );
    expect(changes(log).slice(1, 3)).toMatchObject([
      { type: 'arrive', time: 200 },
      { type: 'complete', time: 308 },
    ]);
  });

  it('asks for one reset, 60 s after the work is done', () => {
    const { log } = run(createState([technician()], [job()]), 600);
    expect(log.filter((a) => a.type === 'reset')).toEqual([
      { type: 'reset', time: 380 },
    ]);
  });

  it('does not ask for a reset while any company has work', () => {
    const state = createState(
      [technician(), technician({ id: 't2', companyId: 'c2' })],
      [
        job({
          companyId: 'c2',
          technicianId: 't2',
          durationMinutes: 480,
        }),
      ],
    );
    expect(run(state, 1000).log.some((a) => a.type === 'reset')).toBe(false);
  });

  describe('dispatching unassigned work', () => {
    const open = (over: Partial<SimJobInput> = {}) =>
      job({ status: 'UNASSIGNED', technicianId: null, ...over });
    const near = (km: number) => ({ lat: 38 + km * KM, lng: -122 });
    const assigns = (log: Timed[]) =>
      log.flatMap((a) =>
        a.type === 'assign' ? [[a.technicianId, a.jobId, a.time]] : [],
      );

    it('takes the nearest job after the pause, then starts it', () => {
      const state = createState(
        [technician()],
        [
          open({ id: 'far', destination: near(3) }),
          open({ id: 'near', reference: 'FW-9', destination: near(1) }),
        ],
      );
      expect(changes(run(state, 21).log)).toEqual([
        {
          type: 'assign',
          companyId: 'c1',
          technicianId: 't1',
          jobId: 'near',
          time: 20,
        },
        {
          type: 'start',
          companyId: 'c1',
          technicianId: 't1',
          jobId: 'near',
          time: 21,
        },
      ]);
    });

    it('goes by reference between equally near jobs', () => {
      const state = createState(
        [technician()],
        [
          open({ id: 'b', reference: 'FW-2' }),
          open({ id: 'a', reference: 'FW-1' }),
        ],
      );
      expect(assigns(run(state, 20).log)).toEqual([['t1', 'a', 20]]);
    });

    it('skips jobs of another trade or company', () => {
      const state = createState(
        [technician()],
        [
          open({ id: 'wiring', trade: 'ELECTRICAL', destination: near(0) }),
          open({ id: 'theirs', companyId: 'c2', destination: near(0) }),
          open({ id: 'ours' }),
        ],
      );
      expect(assigns(run(state, 20).log)).toEqual([['t1', 'ours', 20]]);
    });

    it('finishes its own jobs before taking another', () => {
      const state = createState(
        [technician()],
        [job({ id: 'own' }), open({ id: 'extra', destination: BASE })],
      );
      const order = changes(run(state, 341).log).map((a) =>
        a.type === 'reset' ? a.type : `${a.type} ${a.jobId}`,
      );
      expect(order).toEqual([
        'start own',
        'arrive own',
        'complete own',
        'assign extra',
        'start extra',
      ]);
    });

    it('gives one job to one of two idle technicians', () => {
      const state = createState(
        [technician({ id: 't2' }), technician({ id: 't1' })],
        [open()],
      );
      expect(assigns(run(state, 100).log)).toEqual([['t1', 'j1', 20]]);
    });

    it('lets each pick a different job in the same step', () => {
      const state = createState(
        [technician({ id: 't2' }), technician({ id: 't1' })],
        [
          open({ id: 'near', destination: near(1) }),
          open({ id: 'far', destination: near(2) }),
        ],
      );
      expect(assigns(run(state, 20).log)).toEqual([
        ['t1', 'near', 20],
        ['t2', 'far', 20],
      ]);
    });

    it('gives an off duty technician nothing', () => {
      const state = createState([technician({ status: 'OFF_DUTY' })], [open()]);
      expect(run(state, 100).log).toEqual([{ type: 'reset', time: 60 }]);
    });

    it('waits with the reset while a job can still be taken', () => {
      const state = createState([technician()], [open()]);
      const { log } = run(state, 600);
      // Assigned at 20, driven from 21, 120 s of work from 201.
      expect(log.filter((a) => a.type === 'reset')).toEqual([
        { type: 'reset', time: 381 },
      ]);
    });

    it('is not held up by a job nobody can take', () => {
      const state = createState(
        [technician()],
        [open({ trade: 'ELECTRICAL' })],
      );
      expect(run(state, 100).log).toEqual([{ type: 'reset', time: 60 }]);
    });
  });

  describe('rebuilt from the database', () => {
    it('keeps the progress of what did not change', () => {
      const first = run(createState([technician()], [job()]), 110);
      const moved = first.state.technicians[0]!.position;
      const rebuilt = createState(
        [technician({ status: 'EN_ROUTE', position: moved })],
        [job({ status: 'EN_ROUTE' })],
        first.state,
      );
      expect(changes(run(rebuilt, 100).log)[0]).toMatchObject({
        type: 'arrive',
        time: 90,
      });
    });

    it('plans a new route when the destination moved', () => {
      const first = run(createState([technician()], [job()]), 110);
      const rebuilt = createState(
        [technician({ status: 'EN_ROUTE' })],
        [job({ status: 'EN_ROUTE', destination: BASE })],
        first.state,
      );
      expect(rebuilt.technicians[0]?.activity).toMatchObject({ path: null });
    });

    it('frees the technician of a job that was cancelled', () => {
      const first = run(createState([technician()], [job()]), 110);
      const rebuilt = createState([technician()], [], first.state);
      expect(run(rebuilt, 59).log).toEqual([]);
    });
  });

  describe('jobs booked for a later day', () => {
    const now = Date.UTC(2026, 11, 24, 10);
    const tomorrow = Date.UTC(2026, 11, 25);
    const state = (...jobs: SimJobInput[]) =>
      createState([technician()], jobs, undefined, now);

    it('are left alone, and do not hold the round open', () => {
      const { log } = run(state(job({ scheduledStart: tomorrow })), 100);
      expect(log).toEqual([{ type: 'reset', time: 60 }]);
    });

    it('wait while the jobs of today are worked through', () => {
      const later = job({
        id: 'j2',
        reference: 'FW-0',
        scheduledStart: tomorrow,
      });
      const { log } = run(state(later, job()), 400);
      expect(changes(log)).toMatchObject([
        { type: 'start', jobId: 'j1' },
        { type: 'arrive', jobId: 'j1' },
        { type: 'complete', time: 320, jobId: 'j1' },
        { type: 'reset', time: 380 },
      ]);
    });

    it.each([
      ['the last moment of today', tomorrow - 1],
      ['an earlier day', Date.UTC(2026, 11, 23, 9)],
      ['no time', null],
    ])('are not those of %s', (_label, scheduledStart) => {
      const { log } = run(state(job({ scheduledStart })), 20);
      expect(log).toMatchObject([{ type: 'start', jobId: 'j1' }]);
    });
  });

  it('leaves its input untouched', () => {
    const state = createState([technician()], [job()]);
    const copy = structuredClone(state);
    step(state, 100);
    expect(state).toEqual(copy);
  });
});

/**
 * One round of the seeded Fixwell data at the default pace: how many technicians
 * moved in each real second, and in which of those the last one arrived.
 */
async function seededRound() {
  const { SIMULATOR_SPEED, SIMULATOR_TICK_MS } = validateEnv({
    DATABASE_URL: 'postgresql://localhost/db',
  });
  const dt = (SIMULATOR_TICK_MS / 1000) * SIMULATOR_SPEED;
  const planner = new StraightLineRoutePlanner();
  let state = createState(
    TECHNICIANS.filter((t) => t.companyId === FIXWELL_ID).map((t) => ({
      id: t.id,
      companyId: t.companyId,
      status: t.status,
      trades: t.trades,
      position: { lat: t.lat ?? t.baseLat, lng: t.lng ?? t.baseLng },
    })),
    JOBS.flatMap((j) => {
      const { status, technicianId, startMinutes } = j;
      return j.companyId === FIXWELL_ID &&
        (status === 'UNASSIGNED' ||
          status === 'ASSIGNED' ||
          status === 'EN_ROUTE' ||
          status === 'IN_PROGRESS')
        ? [
            {
              ...j,
              status,
              technicianId,
              destination: { lat: j.lat, lng: j.lng },
              scheduledStart: (startMinutes ?? 0) * 60_000,
            },
          ]
        : [];
    }),
  );

  /** Per real second, how many technicians moved. */
  const moving: number[] = [];
  let lastArrival = 0;
  let done = false;
  while (!done && moving.length < 3600) {
    for (const t of state.technicians) {
      if (t.activity.kind === 'travelling' && !t.activity.path) {
        const path = await planner.route(t.position, t.activity.destination);
        state = withRoute(state, t.id, path);
      }
    }
    const result = step(state, dt);
    state = result.state;
    done = result.actions.some((a) => a.type === 'reset');
    moving.push(result.actions.filter((a) => a.type === 'move').length);
    if (result.actions.some((a) => a.type === 'arrive')) {
      lastArrival = moving.length;
    }
  }
  return { state, moving, lastArrival };
}

// The point of the pacing: a visitor should see the map move.
describe('a round of the seeded data', () => {
  it('gets through every job', async () => {
    await expect(seededRound()).resolves.toMatchObject({ state: { jobs: [] } });
  });

  it('keeps two technicians moving 60% of the time', async () => {
    const { moving, lastArrival } = await seededRound();
    const round = moving.slice(
      moving.findIndex((count) => count > 0),
      lastArrival,
    );
    const share = round.filter((count) => count >= 2).length / round.length;
    expect(share).toBeGreaterThanOrEqual(0.6);
  });
});
