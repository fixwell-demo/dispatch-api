import type { PrismaClient } from '../generated/prisma/client.js';
import { COMPANIES, JOBS, TECHNICIANS } from './data.js';

export interface SeedCounts {
  companies: number;
  technicians: number;
  jobs: number;
}

/**
 * Replaces all data with the fixtures. Job times are placed on the UTC day of
 * `now`, so the demo always shows jobs for "today".
 */
export async function seed(
  prisma: PrismaClient,
  { now = new Date() }: { now?: Date } = {},
): Promise<SeedCounts> {
  const dayStart = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const technicians = TECHNICIANS.map((technician) => ({
    ...technician,
    positionAt: technician.lat === null ? null : now,
  }));
  const jobs = JOBS.map(({ startMinutes, ...job }) => ({
    ...job,
    scheduledStart:
      startMinutes === null ? null : new Date(dayStart + startMinutes * 60_000),
  }));

  // Children go first on delete and last on insert (foreign keys restrict).
  const [, , , companyRows, technicianRows, jobRows] =
    await prisma.$transaction([
      prisma.job.deleteMany(),
      prisma.technician.deleteMany(),
      prisma.company.deleteMany(),
      prisma.company.createMany({ data: COMPANIES }),
      prisma.technician.createMany({ data: technicians }),
      prisma.job.createMany({ data: jobs }),
    ]);

  return {
    companies: companyRows.count,
    technicians: technicianRows.count,
    jobs: jobRows.count,
  };
}
