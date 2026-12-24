import type { LatLng } from '../simulator/geo.js';
import type { BusyInterval } from './slots.js';

/** A job its technician has not finished. */
export interface PendingJob {
  reference: string;
  status: 'ASSIGNED' | 'EN_ROUTE' | 'IN_PROGRESS';
  scheduledStart: Date | null;
  durationMinutes: number;
  location: LatLng;
}

/**
 * Whether the plan no longer says when the job takes place: it is under way,
 * overdue, or was never given a start.
 */
export function isPending(
  { status, scheduledStart }: PendingJob,
  now: Date,
): boolean {
  return status !== 'ASSIGNED' || !scheduledStart || scheduledStart < now;
}

// Under way first, then what is overdue, then what was never planned.
const rank = ({ status, scheduledStart }: PendingJob): number => {
  if (status === 'IN_PROGRESS') return 0;
  if (status === 'EN_ROUTE') return 1;
  return scheduledStart ? 2 : 3;
};

const byOrder = (a: PendingJob, b: PendingJob): number =>
  rank(a) - rank(b) ||
  (a.scheduledStart?.getTime() ?? 0) - (b.scheduledStart?.getTime() ?? 0) ||
  a.reference.localeCompare(b.reference);

/**
 * Pending work laid end to end from `now`, setting off from `from`. Each
 * interval begins when the technician sets off towards its job, so that nothing
 * fits in front of a drive; a job in progress has none.
 */
export function stackPending(
  jobs: PendingJob[],
  {
    now,
    from,
    driveSeconds,
  }: {
    now: Date;
    from: LatLng;
    driveSeconds: (from: LatLng, to: LatLng) => number;
  },
): BusyInterval[] {
  let free = now.getTime();
  let at = from;
  return jobs.toSorted(byOrder).map((job) => {
    const drive =
      job.status === 'IN_PROGRESS' ? 0 : driveSeconds(at, job.location);
    const start = new Date(free);
    free += drive * 1000 + job.durationMinutes * 60_000;
    at = job.location;
    return { start, end: new Date(free), location: job.location };
  });
}
