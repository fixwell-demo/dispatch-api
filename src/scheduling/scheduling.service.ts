import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Job, Prisma } from '../generated/prisma/client.js';
import { JobStatus, TechnicianStatus } from '../generated/prisma/enums.js';
import type { JobDto } from '../jobs/dto/job.dto.js';
import { JobsService, slotTaken } from '../jobs/jobs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type LatLng,
  ROUTING_PROVIDER,
  type RoutingProvider,
} from '../routing/routing-provider.js';
import { RunLog } from '../runs/run-log.js';
import { Clock } from './clock.js';
import type { BookSlotDto } from './dto/book-slot.dto.js';
import type { ListSlotsQuery } from './dto/list-slots.query.js';
import { type SlotListDto, toSlotDto } from './dto/slot.dto.js';
import { isPending, type PendingJob, stackPending } from './pending.js';
import {
  type BusyInterval,
  checkSlot,
  HORIZON_DAYS,
  proposeSlots,
  type SlotTechnician,
} from './slots.js';
import {
  bookingInput,
  proposalsOutput,
  refusalText,
  slotsInput,
} from './scheduling-run.js';

/**
 * Proposals are planned from this far ahead, so that they can still be booked
 * after the time it takes to read them and pick one.
 */
const PROPOSAL_LEAD_MINUTES = 5;
const BOOKING_ATTEMPTS = 3;

const SCHEDULABLE: JobStatus[] = [JobStatus.UNASSIGNED, JobStatus.ASSIGNED];
/** Under way, so it takes up its technician's time whenever it was booked for. */
const STARTED: JobStatus[] = [JobStatus.EN_ROUTE, JobStatus.IN_PROGRESS];

/** When a search for slots looks. */
interface Search {
  now: Date;
  /** The time pending work is stacked from. */
  startedFrom: Date;
  /** The search begins on the day of this. */
  after: Date;
}

/** A technician with their work: what has a planned time, and what is pending. */
interface Candidate {
  id: string;
  name: string;
  /** Only for a search that can start today: the rules use it for no other. */
  position: LatLng | null;
  base: LatLng;
  planned: BusyInterval[];
  pending: PendingJob[];
}

/** A job or one of its technician's moved since the drive times were fetched. */
class OutdatedDriveTimes extends Error {}

const locationOf = ({ lat, lng }: LatLng): LatLng => ({ lat, lng });
const keyOf = ({ lat, lng }: LatLng) => `${lat},${lng}`;
const pairOf = (from: LatLng, to: LatLng) => `${keyOf(from)}|${keyOf(to)}`;
const startOfDay = (date: Date) =>
  new Date(date.getTime() - (date.getTime() % 86_400_000));
/** 3 decimals, about 100 metres: small moves ask the same drive times. */
const onGrid = (degrees: number) => Math.round(degrees * 1000) / 1000;
const originOf = ({ position, base }: Candidate) => position ?? base;
const unique = (points: LatLng[]) => [
  ...new Map(points.map((point) => [keyOf(point), point])).values(),
];

/** An unfinished job of a technician, as the planned time or pending work. */
function workOf(job: Job, now: Date) {
  const { status, scheduledStart, durationMinutes } = job;
  const work: PendingJob = {
    reference: job.reference,
    status: status as PendingJob['status'],
    scheduledStart,
    durationMinutes,
    location: locationOf(job),
  };
  if (!scheduledStart || isPending(work, now)) return { pending: work };
  const end = new Date(scheduledStart.getTime() + durationMinutes * 60_000);
  return {
    planned: { start: scheduledStart, end, location: work.location },
  };
}

/** What the slot rules are told: pending work stacked among the planned. */
function toSlotTechnician(
  candidate: Candidate,
  now: Date,
  driveSeconds: (from: LatLng, to: LatLng) => number,
): SlotTechnician {
  const { id, name, position, base, planned, pending } = candidate;
  const stacked = stackPending(pending, {
    now,
    from: originOf(candidate),
    driveSeconds,
  });
  return { id, name, position, base, busy: [...planned, ...stacked] };
}

@Injectable()
export class SchedulingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly clock: Clock,
    @Inject(ROUTING_PROVIDER) private readonly routing: RoutingProvider,
    private readonly runs: RunLog,
  ) {}

  async slotsFor(
    companyId: string,
    jobId: string,
    query: ListSlotsQuery,
  ): Promise<SlotListDto> {
    return this.recorded(
      (found) => this.propose(companyId, jobId, query, found),
      slotsInput,
      proposalsOutput,
    );
  }

  async book(
    companyId: string,
    jobId: string,
    dto: BookSlotDto,
  ): Promise<JobDto> {
    return this.recorded(
      (found) => this.schedule(companyId, jobId, dto, found),
      (job) => bookingInput(job, new Date(dto.start)),
      () => ({ output: 'booked' }),
    );
  }

  /**
   * Runs `work` and records how it went, once it has found its job: before that
   * there is nothing to say about it.
   */
  private async recorded<T>(
    work: (found: (job: Job) => void) => Promise<T>,
    input: (job: Job) => string,
    answer: (result: T) => { output: string },
  ): Promise<T> {
    const started = performance.now();
    let job: Job | undefined;
    const record = (ok: boolean, told: () => { output: string }) => {
      this.runs.observe(() => {
        if (!job || !this.runs.covers(job.companyId)) return;
        this.runs.record('drive-time-scheduling', {
          input: input(job),
          ...told(),
          durationMs: performance.now() - started,
          ok,
        });
      });
    };
    try {
      const result = await work((found) => {
        job = found;
      });
      record(true, () => answer(result));
      return result;
    } catch (error) {
      record(false, () => ({ output: refusalText(error) }));
      throw error;
    }
  }

  private async propose(
    companyId: string,
    jobId: string,
    { after, limit }: ListSlotsQuery,
    found: (job: Job) => void,
  ): Promise<SlotListDto> {
    const now = this.clock.now();
    const job = await this.findJob(this.prisma, companyId, jobId);
    found(job);
    if (!SCHEDULABLE.includes(job.status)) {
      throw new ConflictException(
        'Only an unassigned or assigned job can be scheduled',
      );
    }
    const earliest = new Date(now.getTime() + PROPOSAL_LEAD_MINUTES * 60_000);
    const asked = after === undefined ? earliest : new Date(after);
    const search = {
      now,
      startedFrom: earliest,
      after: asked > earliest ? asked : earliest,
    };
    const technicians = await this.candidates(this.prisma, job, search);
    const { driveSeconds, estimated } = await this.driveTimes(job, technicians);
    const slots = proposeSlots({
      job: {
        durationMinutes: job.durationMinutes,
        location: locationOf(job),
      },
      now,
      after: search.after,
      technicians: technicians.map((candidate) =>
        toSlotTechnician(candidate, search.startedFrom, driveSeconds),
      ),
      driveSeconds,
      limit,
      horizonDays: HORIZON_DAYS,
    });
    return {
      job: { id: job.id, reference: job.reference },
      estimated,
      slots: slots.map(toSlotDto),
    };
  }

  /**
   * Drive times are fetched first, so that no network call holds a lock. If the
   * places have changed by the time the locks are held, it starts over.
   */
  private async schedule(
    companyId: string,
    jobId: string,
    { technicianId, start }: BookSlotDto,
    found: (job: Job) => void,
  ): Promise<JobDto> {
    const startAt = new Date(start);
    for (let attempt = 0; attempt < BOOKING_ATTEMPTS; attempt++) {
      const now = this.clock.now();
      const job = await this.findJob(this.prisma, companyId, jobId);
      found(job);
      const known = await this.prisma.technician.findFirst({
        where: { id: technicianId, companyId },
        select: { id: true },
      });
      if (!known) throw new NotFoundException('Not found');
      if (!SCHEDULABLE.includes(job.status) || startAt < now) throw slotTaken();
      const search = { now, startedFrom: now, after: startAt };
      const [seen] = await this.candidates(
        this.prisma,
        job,
        search,
        technicianId,
      );
      if (!seen) throw slotTaken();
      const { driveSeconds, covers } = await this.driveTimes(job, [seen]);

      try {
        return await this.jobs.book(
          companyId,
          jobId,
          { technicianId, start: startAt },
          async (tx) => {
            const current = await this.findJob(tx, companyId, jobId);
            const [fresh] = await this.candidates(
              tx,
              current,
              search,
              technicianId,
            );
            if (!fresh) throw slotTaken();
            // Where they were when asked: the position keeps changing.
            const asked = {
              ...fresh,
              position: seen.position,
              base: seen.base,
            };
            if (!covers(current, asked)) throw new OutdatedDriveTimes();
            const fits = checkSlot(
              {
                job: {
                  durationMinutes: current.durationMinutes,
                  location: locationOf(current),
                },
                now,
                after: now,
                driveSeconds,
              },
              toSlotTechnician(asked, search.startedFrom, driveSeconds),
              startAt,
            );
            if (!fits) throw slotTaken();
          },
        );
      } catch (error) {
        if (!(error instanceof OutdatedDriveTimes)) throw error;
      }
    }
    throw slotTaken();
  }

  private async findJob(
    db: Prisma.TransactionClient,
    companyId: string,
    id: string,
  ): Promise<Job> {
    const job = await db.job.findFirst({ where: { id, companyId } });
    if (!job) throw new NotFoundException('Not found');
    return job;
  }

  /**
   * Who of the job's company may do it, with what else takes their time. The
   * relation is by company as well, so no other company's job comes along.
   */
  private async candidates(
    db: Prisma.TransactionClient,
    job: Job,
    { now, startedFrom, after }: Search,
    technicianId?: string,
  ): Promise<Candidate[]> {
    // Jobs booked past these days cannot come between the search and a slot.
    const horizonEnd = new Date(
      startOfDay(after).getTime() + HORIZON_DAYS * 86_400_000,
    );
    const rows = await db.technician.findMany({
      where: {
        id: technicianId,
        companyId: job.companyId,
        trades: { has: job.trade },
        status: { not: TechnicianStatus.OFF_DUTY },
      },
      include: {
        jobs: {
          where: {
            id: { not: job.id },
            OR: [
              { status: { in: STARTED } },
              { status: JobStatus.ASSIGNED, scheduledStart: null },
              {
                status: JobStatus.ASSIGNED,
                scheduledStart: { lt: horizonEnd },
              },
            ],
          },
        },
      },
    });
    const today = startOfDay(after).getTime() === startOfDay(now).getTime();
    return rows.map(({ id, name, lat, lng, baseLat, baseLng, jobs }) => {
      const work = jobs.map((other) => workOf(other, startedFrom));
      return {
        id,
        name,
        position:
          !today || lat === null || lng === null
            ? null
            : { lat: onGrid(lat), lng: onGrid(lng) },
        base: { lat: baseLat, lng: baseLng },
        planned: work.flatMap(({ planned }) => planned ?? []),
        pending: work.flatMap(({ pending }) => pending ?? []),
      };
    });
  }

  /**
   * Everything the slot rules and the stack of pending work can ask about, in
   * two calls: towards the job, and the pending ones, from wherever a
   * technician may set off, and from the job on to their others.
   */
  private async driveTimes(job: Job, technicians: Candidate[]) {
    const target = locationOf(job);
    const locations = ({ planned, pending }: Candidate) =>
      [...planned, ...pending].map(({ location }) => location);
    const busy = unique(technicians.flatMap(locations));
    const origins = unique([
      ...technicians.flatMap((t) =>
        t.position ? [t.position, t.base] : [t.base],
      ),
      ...busy,
    ]);
    const destinations = unique([
      target,
      ...technicians.flatMap((t) => t.pending.map(({ location }) => location)),
    ]);
    const none = { seconds: [], estimated: false };
    const [towards, onwards] = await Promise.all([
      origins.length
        ? this.routing.durations(origins, destinations)
        : Promise.resolve(none),
      busy.length ? this.routing.durations([target], busy) : none,
    ]);

    const table = new Map<string, number | undefined>([
      ...origins.flatMap((from, i) =>
        destinations.map(
          (to, j) => [pairOf(from, to), towards.seconds[i]?.[j]] as const,
        ),
      ),
      ...busy.map(
        (to, i) => [pairOf(target, to), onwards.seconds[0]?.[i]] as const,
      ),
    ]);
    const has = (from: LatLng, to: LatLng) => table.has(pairOf(from, to));
    return {
      estimated: towards.estimated || onwards.estimated,
      driveSeconds: (from: LatLng, to: LatLng): number => {
        const seconds = table.get(pairOf(from, to));
        if (seconds === undefined) throw new Error('A drive time not fetched');
        return seconds;
      },
      /** Whether these are still the places the times were fetched for. */
      covers: (current: Job, technician: Candidate) =>
        keyOf(current) === keyOf(target) &&
        locations(technician).every(
          (location) => has(location, target) && has(target, location),
        ) &&
        technician.pending.every(({ location }) =>
          [
            originOf(technician),
            ...technician.pending.map((other) => other.location),
          ].every((from) => has(from, location)),
        ),
    };
  }
}
