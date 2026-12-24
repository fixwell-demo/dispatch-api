import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Paginated } from '../common/paginated.js';
import type { Prisma } from '../generated/prisma/client.js';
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

const FINISHED: JobStatus[] = [JobStatus.COMPLETED, JobStatus.CANCELLED];
const ASSIGNABLE: JobStatus[] = [JobStatus.UNASSIGNED, JobStatus.ASSIGNED];

const MISSING_TRADE = 'Technician does not have the required trade';

const notAssignable = () =>
  new ConflictException('Only an unassigned or assigned job can be assigned');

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
  constructor(private readonly prisma: PrismaService) {}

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
        orderBy: [
          { scheduledStart: { sort: 'asc', nulls: 'last' } },
          { reference: 'asc' },
        ],
        skip: offset,
        take: limit,
      }),
      this.prisma.job.count({ where }),
    ]);
    return { data: rows.map(toJobDto), total, limit, offset };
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
        where: { id, companyId, status: { notIn: FINISHED } },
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
        throw new ConflictException(
          'A completed or cancelled job cannot be changed',
        );
      }
      return toJobDto(job);
    });
  }

  async assign(
    companyId: string,
    id: string,
    technicianId: string,
  ): Promise<JobDto> {
    return this.prisma.$transaction(async (tx) => {
      const job = await this.find(tx, companyId, id);
      if (!ASSIGNABLE.includes(job.status)) throw notAssignable();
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
        where: { id, companyId, status: { in: ASSIGNABLE } },
        data: { technicianId, status: JobStatus.ASSIGNED },
      });
      // The job moved on after the read above.
      if (count === 0) throw notAssignable();
      return toJobDto(await this.find(tx, companyId, id));
    });
  }

  async changeStatus(
    companyId: string,
    id: string,
    status: JobStatus,
  ): Promise<JobDto> {
    return this.prisma.$transaction(async (tx) => {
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
      if (technicianStatus && job.technician) {
        // Setting off needs a free technician who still has the trade. The
        // conditions are part of the write, and throwing takes the job change
        // back.
        const starting = status === JobStatus.EN_ROUTE;
        const technician = { id: job.technician.id, companyId };
        const moved = await tx.technician.updateMany({
          where: starting
            ? {
                ...technician,
                status: TechnicianStatus.AVAILABLE,
                trades: { has: job.trade },
              }
            : technician,
          data: { status: technicianStatus },
        });
        if (starting && moved.count === 0) {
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
      return toJobDto(job);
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

/** For a validated date-time string; undefined stays undefined. */
function toDate(value: string | undefined): Date | undefined {
  return value === undefined ? undefined : new Date(value);
}
