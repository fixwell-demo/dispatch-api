import type { LatLng } from '../simulator/geo.js';

/** Proposals and bookings start on these boundaries. */
export const SLOT_STEP_MINUTES = 5;
/** How far the search for a slot goes, counting the day of `after`. */
export const HORIZON_DAYS = 7;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const STEP_MS = SLOT_STEP_MINUTES * MINUTE_MS;
/** 08:00 to 18:00 UTC. */
const OPENS_MS = 8 * 3_600_000;
const CLOSES_MS = 18 * 3_600_000;

export interface BusyInterval {
  start: Date;
  end: Date;
  location: LatLng;
}

export interface SlotTechnician {
  id: string;
  name: string;
  position: LatLng | null;
  base: LatLng;
  busy: BusyInterval[];
}

export type ComingFrom = 'CURRENT_POSITION' | 'PREVIOUS_JOB' | 'BASE';

export interface SlotQuery {
  job: { durationMinutes: number; location: LatLng };
  now: Date;
  /** The earliest the technician may set off, and so start. */
  after: Date;
  driveSeconds: (from: LatLng, to: LatLng) => number;
}

export interface Proposal {
  technicianId: string;
  technicianName: string;
  start: Date;
  end: Date;
  driveSecondsBefore: number;
  comingFrom: ComingFrom;
}

type Arrival = Pick<Proposal, 'driveSecondsBefore' | 'comingFrom'>;

const dayOf = (ms: number) => ms - (ms % DAY_MS);
const roundUp = (ms: number) => Math.ceil(ms / STEP_MS) * STEP_MS;

/** When the technician may set off towards a slot on this day. */
const departure = (after: Date, day: number) =>
  Math.max(after.getTime(), day + OPENS_MS);

/**
 * How the technician gets to the job if it starts at `start`; null when it
 * cannot start then.
 */
export function checkSlot(
  { job, now, after, driveSeconds }: SlotQuery,
  technician: SlotTechnician,
  start: Date,
): Arrival | null {
  const from = start.getTime();
  const to = from + job.durationMinutes * MINUTE_MS;
  const day = dayOf(from);
  if (from < after.getTime()) return null;
  if (from < day + OPENS_MS || to > day + CLOSES_MS) return null;

  // Where they are now says where they set off from, unless another job ends
  // between now and the slot.
  const position =
    day === dayOf(now.getTime()) &&
    !technician.busy.some(
      ({ end }) => end.getTime() > now.getTime() && end.getTime() <= from,
    )
      ? technician.position
      : null;

  let previous: BusyInterval | undefined;
  for (const other of technician.busy) {
    const ends = other.end.getTime();
    // Already behind them: the position is newer than that job.
    if (position && ends <= now.getTime()) continue;
    if (ends + driveSeconds(other.location, job.location) * 1000 <= from) {
      if (dayOf(ends) === day && ends >= (previous?.end.getTime() ?? 0)) {
        previous = other;
      }
      continue;
    }
    const next = to + driveSeconds(job.location, other.location) * 1000;
    if (next > other.start.getTime()) return null;
  }

  if (!position && previous) {
    const drive = driveSeconds(previous.location, job.location);
    // Long after that job ended, the drive on from it is still to be done.
    const setOff = Math.max(previous.end.getTime(), now.getTime());
    if (setOff + drive * 1000 > from) return null;
    return { driveSecondsBefore: drive, comingFrom: 'PREVIOUS_JOB' };
  }
  const drive = driveSeconds(position ?? technician.base, job.location);
  if (departure(after, day) + drive * 1000 > from) return null;
  return {
    driveSecondsBefore: drive,
    comingFrom: position ? 'CURRENT_POSITION' : 'BASE',
  };
}

/**
 * The first start of one day that works. A start can only become possible when a
 * drive is just done, so only those moments are tried.
 */
function earliestOn(
  day: number,
  query: SlotQuery,
  technician: SlotTechnician,
): Proposal | undefined {
  const { job, now, after, driveSeconds } = query;
  const setOff = departure(after, day);
  const arrival = (from: number, location: LatLng) =>
    from + driveSeconds(location, job.location) * 1000;
  const candidates = [
    setOff,
    arrival(setOff, technician.base),
    ...(technician.position ? [arrival(setOff, technician.position)] : []),
    ...technician.busy.flatMap(({ end, location }) => [
      arrival(end.getTime(), location),
      arrival(Math.max(end.getTime(), now.getTime()), location),
    ]),
  ]
    .map(roundUp)
    .toSorted((a, b) => a - b);

  for (const candidate of candidates) {
    const start = new Date(candidate);
    // A job's end may push a candidate out of this day.
    if (dayOf(candidate) !== day) continue;
    const found = checkSlot(query, technician, start);
    if (!found) continue;
    return {
      technicianId: technician.id,
      technicianName: technician.name,
      start,
      end: new Date(candidate + job.durationMinutes * MINUTE_MS),
      ...found,
    };
  }
  return undefined;
}

/**
 * The earliest slot of each technician within `horizonDays` days, counting from
 * the day of `after`: soonest first, then the shortest drive.
 */
export function proposeSlots({
  technicians,
  limit,
  horizonDays,
  ...query
}: SlotQuery & {
  technicians: SlotTechnician[];
  limit: number;
  horizonDays: number;
}): Proposal[] {
  const firstDay = dayOf(query.after.getTime());
  return technicians
    .flatMap((technician) => {
      for (let i = 0; i < horizonDays; i++) {
        const found = earliestOn(firstDay + i * DAY_MS, query, technician);
        if (found) return [found];
      }
      return [];
    })
    .toSorted(
      (a, b) =>
        a.start.getTime() - b.start.getTime() ||
        a.driveSecondsBefore - b.driveSecondsBefore ||
        a.technicianId.localeCompare(b.technicianId),
    )
    .slice(0, limit);
}
