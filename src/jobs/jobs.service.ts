import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Paginated } from '../common/paginated.js';
import { currentOrigin } from '../events/change-origin.js';
import { EventBus } from '../events/event-bus.js';
import { Prisma } from '../generated/prisma/client.js';
import { JobStatus, TechnicianStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateJobDto } from './dto/create-job.dto.js';
import {
  type JobDto,
  type JobWithTechnician,
  toJobDto,
} from './dto/job.dto.js';
import type { ListJobsQuery } from './dto/list-jobs.query.js';
import type { UpdateJobDto } from './dto/update-job.dto.js';
import {
  canTransition,
  JOB_TRANSITIONS,
  technicianStatusFor,
} from './job-status.js';

const include = {
  technician: { select: { id: true, name: true } },
} satisfies Prisma.JobInclude;

const FINISHED_STATUSES: JobStatus[] = [
  JobStatus.COMPLETED,
  JobStatus.CANCELLED,
];
/** The order jobs are listed in. */
const JOB_ORDER: Prisma.JobOrderByWithRelationInput[] = [
  { scheduledStart: { sort: 'asc', nulls: 'last' } },
  { reference: 'asc' },
];
const ASSIGNABLE: JobStatus[] = [JobStatus.UNASSIGNED, JobStatus.ASSIGNED];

const MISSING_TRADE = 'Technician does not have the required trade';

const notAssignable = () =>
  new ConflictException('Only an unassigned or assigned job can be assigned');

const finished = () =>
  new ConflictException('A completed or cancelled job cannot be changed');

export const slotTaken = () =>
  new ConflictException('The slot is no longer free');

/** `current` is the status the job has now. */
const statusConflict = (current: JobStatus, target: JobStatus) =>
  new ConflictException({
    statusCode: 409,
    // It can still be allowed when another request moved the job in between.
    message: canTransition(current, target)
      ? 'The job changed meanwhile, try again'
      : `Cannot change status from ${current} to ${target}`,
    error: 'Conflict',
    allowed: JOB_TRANSITIONS[current],
  });

/**
 * Every query here filters by the caller's company.
 *
 * A write that depends on the job's status repeats that condition in its own
 * `updateMany`, so the database checks it under the row lock: of two competing
 * requests only one matches.
 */
@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventBus,
  ) {}

  async list(
    companyId: string,
    { status, trade, technicianId, from, to, limit, offset }: ListJobsQuery,
  ): Promise<Paginated<JobDto>> {
    const where: Prisma.JobWhereInput = {
      companyId,
      status,
      trade,
      technicianId,
      // A null start matches no comparison, so a range leaves those jobs out.
      scheduledStart:
        from || to ? { gte: toDate(from), lt: toDate(to) } : undefined,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.job.findMany({
        where,
        include,
        orderBy: JOB_ORDER,
        skip: offset,
        take: limit,
      }),
      this.prisma.job.count({ where }),
    ]);
    return { data: rows.map(toJobDto), total, limit, offset };
  }

  /** Every job still open or waiting, in the order of the list. */
  async listUnfinished(companyId: string): Promise<JobDto[]> {
    const rows = await this.prisma.job.findMany({
      where: { companyId, status: { notIn: FINISHED_STATUSES } },
      include,
      orderBy: JOB_ORDER,
    });
    return rows.map(toJobDto);
  }

  async get(companyId: string, id: string): Promise<JobDto> {
    return toJobDto(await this.find(this.prisma, companyId, id));
  }

  async create(companyId: string, dto: CreateJobDto): Promise<JobDto> {
    const { reference, title, trade, customerName, address } = dto;
    const { lat, lng, scheduledStart, durationMinutes } = dto;
    const row = await this.prisma.job.create({
      data: {
        companyId,
        reference,
        title,
        trade,
        customerName,
        address,
        lat,
        lng,
        scheduledStart: toDate(scheduledStart),
        durationMinutes,
      },
      include,
    });
    return toJobDto(row);
  }

  async update(
    companyId: string,
    id: string,
    dto: UpdateJobDto,
  ): Promise<JobDto> {
    const { title, address, lat, lng, scheduledStart, durationMinutes } = dto;
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.job.updateMany({
        where: { id, companyId, status: { notIn: FINISHED_STATUSES } },
        data: {
          title,
          address,
          lat,
          lng,
          scheduledStart:
            scheduledStart === null ? null : toDate(scheduledStart),
          durationMinutes,
        },
      });
      const job = await this.find(tx, companyId, id);
      if (count === 0) {
        throw finished();
      }
      return toJobDto(job);
    });
  }

  /**
   * `onlyIfUnassigned` refuses to reassign: for a caller that must not replace
   * an assignment made since it last looked.
   */
  async assign(
    companyId: string,
    id: string,
    technicianId: string,
    { onlyIfUnassigned = false }: { onlyIfUnassigned?: boolean } = {},
  ): Promise<JobDto> {
    const from = onlyIfUnassigned ? [JobStatus.UNASSIGNED] : ASSIGNABLE;
    const assigned = await this.prisma.$transaction(async (tx) => {
      const job = await this.find(tx, companyId, id);
      if (!from.includes(job.status)) throw notAssignable();
      const technician = await tx.technician.findFirst({
        where: { id: technicianId, companyId },
        select: { trades: true },
      });
      if (!technician) throw new NotFoundException('Not found');
      // A job's trade never changes, so what was read above still holds.
      if (!technician.trades.includes(job.trade)) {
        throw new ConflictException(MISSING_TRADE);
      }
      const { count } = await tx.job.updateMany({
        where: { id, companyId, status: { in: from } },
        data: { technicianId, status: JobStatus.ASSIGNED },
      });
      // The job moved on after the read above.
      if (count === 0) throw notAssignable();
      return toJobDto(await this.find(tx, companyId, id));
    });
    this.publishStatus(companyId, assigned);
    return assigned;
  }

  /**
   * Creates the job, or updates the plan of an open one, and assigns it, under
   * the rules of `assign`: all in one transaction, so a refusal writes nothing.
   */
  async applyAssignment(
    companyId: string,
    plan: CreateJobDto,
    technicianId: string,
  ): Promise<JobDto> {
    const write = () => this.writeAssignment(companyId, plan, technicianId);
    const assigned = await write().catch((error: unknown) => {
      // Another request created the job, or removed the technician, meanwhile:
      // what is there now decides.
      if (!hasCode(error, 'P2002', 'P2003')) throw error;
      return write();
    });
    this.publishStatus(companyId, assigned);
    return assigned;
  }

  private writeAssignment(
    companyId: string,
    plan: CreateJobDto,
    technicianId: string,
  ): Promise<JobDto> {
    const { reference, title, trade, customerName, address } = plan;
    const { lat, lng, scheduledStart, durationMinutes } = plan;
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.job.findFirst({
        where: { companyId, reference },
        select: { id: true, status: true, trade: true },
      });
      const technician = await tx.technician.findFirst({
        where: { id: technicianId, companyId },
        select: { trades: true },
      });
      if (!technician) {
        throw new UnprocessableEntityException('Unknown company or technician');
      }
      if (existing) {
        if (FINISHED_STATUSES.includes(existing.status)) throw finished();
        if (!ASSIGNABLE.includes(existing.status)) throw notAssignable();
        // A job's trade never changes.
        if (existing.trade !== trade) {
          throw new ConflictException('The job has a different trade');
        }
      }
      if (!technician.trades.includes(trade)) {
        throw new ConflictException(MISSING_TRADE);
      }
      const changes = {
        title,
        address,
        lat,
        lng,
        // Left out, an existing job keeps its own.
        scheduledStart: toDate(scheduledStart),
        durationMinutes,
        technicianId,
        status: JobStatus.ASSIGNED,
      };
      if (!existing) {
        const row = await tx.job.create({
          data: { companyId, reference, trade, customerName, ...changes },
          include,
        });
        return toJobDto(row);
      }
      const { count } = await tx.job.updateMany({
        where: { id: existing.id, companyId, status: { in: ASSIGNABLE } },
        data: changes,
      });
      // The job moved on after the read above.
      if (count === 0) throw notAssignable();
      return toJobDto(await this.find(tx, companyId, existing.id));
    });
  }

  /**
   * Assigns and schedules in one transaction, kept only if `verify` does not
   * throw. It runs holding the technician's row lock, so bookings for one
   * technician take turns and each sees those before it. The job is written
   * first, the order of `changeStatus`, so that the two cannot deadlock.
   */
  async book(
    companyId: string,
    id: string,
    { technicianId, start }: { technicianId: string; start: Date },
    verify: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<JobDto> {
    const booked = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.job.updateMany({
        where: {
          id,
          companyId,
          status: { in: ASSIGNABLE },
          // Not the booking it already has, so that a repeat is refused. Spelt
          // out because a `not` never matches null.
          OR: [
            { status: JobStatus.UNASSIGNED },
            { technicianId: null },
            { technicianId: { not: technicianId } },
            { scheduledStart: null },
            { scheduledStart: { not: start } },
          ],
        },
        data: {
          technicianId,
          scheduledStart: start,
          status: JobStatus.ASSIGNED,
        },
      });
      if (count === 0) {
        await this.find(tx, companyId, id);
        throw slotTaken();
      }
      const locked = await tx.technician.updateMany({
        where: { id: technicianId, companyId },
        data: { updatedAt: new Date() },
      });
      if (locked.count === 0) throw new NotFoundException('Not found');
      await verify(tx);
      return toJobDto(await this.find(tx, companyId, id));
    });
    this.publishStatus(companyId, booked);
    return booked;
  }

  async changeStatus(
    companyId: string,
    id: string,
    status: JobStatus,
  ): Promise<JobDto> {
    const { changed, moved } = await this.prisma.$transaction(async (tx) => {
      const { status: from } = await this.find(tx, companyId, id);
      if (!canTransition(from, status)) throw statusConflict(from, status);
      // Only from the status just read: the technician rule depends on it.
      const { count } = await tx.job.updateMany({
        where: { id, companyId, status: from },
        data: { status },
      });
      // Read under the job's row lock, so a concurrent reassignment is seen.
      const job = await this.find(tx, companyId, id);
      if (count === 0) throw statusConflict(job.status, status);
      const technicianStatus = technicianStatusFor(from, status);
      /** The technician's new status, when this changes it. */
      let moved: { id: string; status: TechnicianStatus } | undefined;
      if (technicianStatus && job.technician) {
        // Setting off needs a free technician who still has the trade. The
        // conditions are part of the write, and throwing takes the job change
        // back.
        const starting = status === JobStatus.EN_ROUTE;
        const technician = { id: job.technician.id, companyId };
        const written = await tx.technician.updateMany({
          where: starting
            ? {
                ...technician,
                status: TechnicianStatus.AVAILABLE,
                trades: { has: job.trade },
              }
            : // So that the count says whether anything changed.
              { ...technician, status: { not: technicianStatus } },
          data: { status: technicianStatus },
        });
        if (written.count > 0) {
          moved = { id: technician.id, status: technicianStatus };
        }
        if (starting && written.count === 0) {
          // Only to say which of the two it was.
          const current = await tx.technician.findFirst({
            where: technician,
            select: { status: true },
          });
          throw new ConflictException(
            current?.status === TechnicianStatus.AVAILABLE
              ? MISSING_TRADE
              : 'Technician is not available',
          );
        }
      }
      return { changed: toJobDto(job), moved };
    });
    this.publishStatus(companyId, changed);
    if (moved) {
      this.events.publish({
        type: 'technician.status_changed',
        companyId,
        technician: moved,
        at: changed.updatedAt,
      });
    }
    return changed;
  }

  /** After the commit only: a rolled back change must not be announced. */
  private publishStatus(companyId: string, job: JobDto): void {
    const { id, reference, status, technician } = job;
    this.events.publish({
      type: 'job.status_changed',
      companyId,
      origin: currentOrigin(),
      job: { id, reference, status, technicianId: technician?.id ?? null },
      at: job.updatedAt,
    });
  }

  private async find(
    db: Prisma.TransactionClient,
    companyId: string,
    id: string,
  ): Promise<JobWithTechnician> {
    const row = await db.job.findFirst({ where: { id, companyId }, include });
    if (!row) throw new NotFoundException('Not found');
    return row;
  }
}

const hasCode = (error: unknown, ...codes: string[]) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  codes.includes(error.code);

/** For a validated date-time string; undefined stays undefined. */
function toDate(value: string | undefined): Date | undefined {
  return value === undefined ? undefined : new Date(value);
}
