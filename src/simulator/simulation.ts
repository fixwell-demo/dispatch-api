// The simulator's rules as a pure state machine: no clock, no I/O. It only asks
// for changes the job rules allow; the service carries them out.
import { TechnicianStatus, type Trade } from '../generated/prisma/enums.js';
import { distanceMeters, type LatLng, moveAlong } from './geo.js';

export const TRAVEL_SPEED_MPS = 40_000 / 3600;
export const START_PAUSE_SECONDS = 20;
export const RESET_DELAY_SECONDS = 60;
/**
 * On-site time is shortened so that the map stays lively: a job takes its
 * duration divided by this, in simulated time. Travel is not shortened.
 */
export const WORK_TIME_COMPRESSION = 25;
const workSeconds = (durationMinutes: number) =>
  (durationMinutes * 60) / WORK_TIME_COMPRESSION;
/** Float sums of tick lengths. */
const EPSILON = 1e-6;

export type OpenStatus = 'UNASSIGNED' | 'ASSIGNED' | 'EN_ROUTE' | 'IN_PROGRESS';

export interface SimTechnicianInput {
  id: string;
  companyId: string;
  status: TechnicianStatus;
  trades: Trade[];
  position: LatLng;
}

export interface SimJobInput {
  id: string;
  companyId: string;
  /** Null exactly while unassigned. */
  technicianId: string | null;
  reference: string;
  trade: Trade;
  status: OpenStatus;
  destination: LatLng;
  durationMinutes: number;
  /** Epoch milliseconds. */
  scheduledStart: number | null;
}

export type Activity =
  | { kind: 'idle'; waitedSeconds: number }
  /** `path` is null until a route has been planned. */
  | {
      kind: 'travelling';
      jobId: string;
      destination: LatLng;
      path: LatLng[] | null;
      offsetMeters: number;
    }
  | { kind: 'working'; jobId: string; remainingSeconds: number };

export interface SimTechnician extends SimTechnicianInput {
  activity: Activity;
}

export interface SimState {
  technicians: SimTechnician[];
  /** Unassigned ones, and assigned ones that can still be worked through. */
  jobs: SimJobInput[];
  /** How long there has been nothing to do. */
  quietSeconds: number;
  resetRequested: boolean;
}

interface OnJob {
  companyId: string;
  technicianId: string;
  jobId: string;
}

export type Action =
  | {
      type: 'move';
      companyId: string;
      technicianId: string;
      position: LatLng;
    }
  | ({ type: 'assign' } & OnJob)
  | ({ type: 'start' } & OnJob)
  | ({ type: 'arrive' } & OnJob)
  | ({ type: 'complete' } & OnJob)
  | { type: 'reset' };

// A job that does not match its technician cannot progress, and must not keep
// the loop from starting over.
function isWorkable(job: SimJobInput, technician: SimTechnicianInput): boolean {
  switch (job.status) {
    case 'UNASSIGNED':
      return false;
    case 'ASSIGNED':
      return (
        technician.status !== TechnicianStatus.OFF_DUTY &&
        technician.trades.includes(job.trade)
      );
    case 'EN_ROUTE':
      return technician.status === TechnicianStatus.EN_ROUTE;
    case 'IN_PROGRESS':
      return technician.status === TechnicianStatus.ON_JOB;
  }
}

/** Booked for a day after that of `now`: not the simulator's to start yet. */
function isForLater(job: SimJobInput, now: number): boolean {
  const tomorrow = (Math.floor(now / 86_400_000) + 1) * 86_400_000;
  return (
    job.status === 'ASSIGNED' &&
    job.scheduledStart !== null &&
    job.scheduledStart >= tomorrow
  );
}

/** Whether this technician could be given the job. */
const canTake = (technician: SimTechnicianInput, job: SimJobInput) =>
  job.status === 'UNASSIGNED' &&
  job.companyId === technician.companyId &&
  technician.trades.includes(job.trade);

/** False when the round is over: nothing assigned, nothing anyone could take. */
function hasWork(
  technicians: SimTechnicianInput[],
  jobs: SimJobInput[],
): boolean {
  return jobs.some(
    (job) =>
      job.status !== 'UNASSIGNED' ||
      technicians.some(
        (t) => t.status === TechnicianStatus.AVAILABLE && canTake(t, job),
      ),
  );
}

const sameSpot = (a: LatLng, b: LatLng) => a.lat === b.lat && a.lng === b.lng;

function activityOf(
  technician: SimTechnicianInput,
  jobs: SimJobInput[],
  previous: Activity | undefined,
): Activity {
  const started = jobs.find(
    (job) =>
      job.technicianId === technician.id &&
      (job.status === 'EN_ROUTE' || job.status === 'IN_PROGRESS'),
  );
  if (!started) {
    return previous?.kind === 'idle'
      ? previous
      : { kind: 'idle', waitedSeconds: 0 };
  }
  const { id: jobId, destination } = started;
  if (started.status === 'EN_ROUTE') {
    return previous?.kind === 'travelling' &&
      previous.jobId === jobId &&
      sameSpot(previous.destination, destination)
      ? previous
      : {
          kind: 'travelling',
          jobId,
          destination,
          path: null,
          offsetMeters: 0,
        };
  }
  return previous?.kind === 'working' && previous.jobId === jobId
    ? previous
    : {
        kind: 'working',
        jobId,
        remainingSeconds: workSeconds(started.durationMinutes),
      };
}

/**
 * The state for what the database says. Progress is taken over from `previous`
 * where technician and job are still doing the same. With `now` (epoch
 * milliseconds), jobs booked for a later day are left out.
 */
export function createState(
  technicians: SimTechnicianInput[],
  jobs: SimJobInput[],
  previous?: SimState,
  now?: number,
): SimState {
  const byId = new Map(technicians.map((t) => [t.id, t]));
  const kept = jobs.filter((job) => {
    if (job.status === 'UNASSIGNED') return true;
    if (now !== undefined && isForLater(job, now)) return false;
    const technician = byId.get(job.technicianId ?? '');
    return technician !== undefined && isWorkable(job, technician);
  });
  const before = new Map(
    previous?.technicians.map((t) => [t.id, t.activity] as const),
  );
  return {
    technicians: technicians.map((technician) => ({
      ...technician,
      activity: activityOf(technician, kept, before.get(technician.id)),
    })),
    jobs: kept,
    quietSeconds: hasWork(technicians, kept)
      ? 0
      : (previous?.quietSeconds ?? 0),
    resetRequested: false,
  };
}

/** Gives a travelling technician the route to follow. */
export function withRoute(
  state: SimState,
  technicianId: string,
  path: LatLng[],
): SimState {
  return {
    ...state,
    technicians: state.technicians.map((t) =>
      t.id === technicianId && t.activity.kind === 'travelling'
        ? { ...t, activity: { ...t.activity, path, offsetMeters: 0 } }
        : t,
    ),
  };
}

/** The closest the technician could take; between equals by reference. */
function nearest(
  technician: SimTechnician,
  jobs: SimJobInput[],
): SimJobInput | undefined {
  const away = (job: SimJobInput) =>
    distanceMeters(technician.position, job.destination);
  return jobs
    .filter((job) => canTake(technician, job))
    .sort(
      (a, b) => away(a) - away(b) || a.reference.localeCompare(b.reference),
    )[0];
}

/** By scheduled start, unscheduled last, then by reference. */
function byUrgency(a: SimJobInput, b: SimJobInput): number {
  const left = a.scheduledStart ?? Number.MAX_SAFE_INTEGER;
  const right = b.scheduledStart ?? Number.MAX_SAFE_INTEGER;
  return left - right || a.reference.localeCompare(b.reference);
}

interface Advanced {
  technician: SimTechnician;
  actions: Action[];
  /** The job's new status, or 'DONE'. */
  job?: { id: string; status: OpenStatus | 'DONE'; technicianId?: string };
}

// At most one change of status per technician and step, so that every status
// lasts long enough to be seen.
function advance(
  technician: SimTechnician,
  jobs: SimJobInput[],
  dt: number,
): Advanced {
  const { id: technicianId, companyId, activity } = technician;
  const unchanged = { technician, actions: [] };
  switch (activity.kind) {
    case 'idle': {
      if (technician.status !== TechnicianStatus.AVAILABLE) return unchanged;
      const own = jobs
        .filter(
          (job) =>
            job.technicianId === technicianId && job.status === 'ASSIGNED',
        )
        .sort(byUrgency)[0];
      const next = own ?? nearest(technician, jobs);
      if (!next) return unchanged;
      const waitedSeconds = activity.waitedSeconds + dt;
      if (waitedSeconds < START_PAUSE_SECONDS - EPSILON) {
        return {
          technician: {
            ...technician,
            activity: { kind: 'idle', waitedSeconds },
          },
          actions: [],
        };
      }
      if (!own) {
        // The pause stays served: the next step starts the job.
        return {
          technician: {
            ...technician,
            activity: { kind: 'idle', waitedSeconds },
          },
          actions: [
            { type: 'assign', companyId, technicianId, jobId: next.id },
          ],
          job: { id: next.id, status: 'ASSIGNED', technicianId },
        };
      }
      return {
        technician: {
          ...technician,
          status: TechnicianStatus.EN_ROUTE,
          activity: {
            kind: 'travelling',
            jobId: next.id,
            destination: next.destination,
            path: null,
            offsetMeters: 0,
          },
        },
        actions: [{ type: 'start', companyId, technicianId, jobId: next.id }],
        job: { id: next.id, status: 'EN_ROUTE' },
      };
    }
    case 'travelling': {
      const { path, jobId, destination } = activity;
      if (!path) return unchanged;
      const moved = moveAlong(
        path,
        activity.offsetMeters,
        TRAVEL_SPEED_MPS * dt,
      );
      // The route may end beside the job, on the road; arriving does not.
      const position = moved.arrived ? destination : moved.position;
      const move: Action = {
        type: 'move',
        companyId,
        technicianId,
        position,
      };
      if (!moved.arrived) {
        return {
          technician: {
            ...technician,
            position,
            activity: { ...activity, offsetMeters: moved.offsetMeters },
          },
          actions: [move],
        };
      }
      const duration = jobs.find((job) => job.id === jobId)?.durationMinutes;
      return {
        technician: {
          ...technician,
          position,
          status: TechnicianStatus.ON_JOB,
          activity: {
            kind: 'working',
            jobId,
            remainingSeconds: workSeconds(duration ?? 0),
          },
        },
        actions: [move, { type: 'arrive', companyId, technicianId, jobId }],
        job: { id: jobId, status: 'IN_PROGRESS' },
      };
    }
    case 'working': {
      const { jobId } = activity;
      const remainingSeconds = activity.remainingSeconds - dt;
      if (remainingSeconds > EPSILON) {
        return {
          technician: {
            ...technician,
            activity: { kind: 'working', jobId, remainingSeconds },
          },
          actions: [],
        };
      }
      return {
        technician: {
          ...technician,
          status: TechnicianStatus.AVAILABLE,
          activity: { kind: 'idle', waitedSeconds: 0 },
        },
        actions: [{ type: 'complete', companyId, technicianId, jobId }],
        job: { id: jobId, status: 'DONE' },
      };
    }
  }
}

/** `dt` simulated seconds later, and what has to happen for that to be true. */
export function step(
  state: SimState,
  dt: number,
): { state: SimState; actions: Action[] } {
  if (!hasWork(state.technicians, state.jobs)) {
    const quietSeconds = state.quietSeconds + dt;
    const due =
      !state.resetRequested && quietSeconds >= RESET_DELAY_SECONDS - EPSILON;
    return {
      state: {
        ...state,
        quietSeconds,
        resetRequested: state.resetRequested || due,
      },
      actions: due ? [{ type: 'reset' }] : [],
    };
  }
  const actions: Action[] = [];
  let jobs = state.jobs;
  // In id order and each seeing what the ones before did, so that two never
  // pick the same job.
  const technicians = [...state.technicians]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((technician) => {
      const result = advance(technician, jobs, dt);
      actions.push(...result.actions);
      const changed = result.job;
      if (changed) {
        const { id, status, technicianId } = changed;
        jobs =
          status === 'DONE'
            ? jobs.filter((job) => job.id !== id)
            : jobs.map((job) =>
                job.id === id
                  ? {
                      ...job,
                      status,
                      technicianId: technicianId ?? job.technicianId,
                    }
                  : job,
              );
      }
      return result.technician;
    });
  return {
    state: { ...state, technicians, jobs, quietSeconds: 0 },
    actions,
  };
}
