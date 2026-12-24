import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import {
  FIXWELL_ID,
  HARBOURLINE_ID,
  TECHNICIAN_IDS,
} from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';

const NOW = new Date('2026-12-24T10:00:00Z');
const COUNTS = { companies: 2, technicians: 11, jobs: 26 };

describe('seeded database', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env['DATABASE_URL'],
    }),
  });

  const counts = async () => ({
    companies: await prisma.company.count(),
    technicians: await prisma.technician.count(),
    jobs: await prisma.job.count(),
  });

  const ids = async () => {
    const select = { id: true } as const;
    const orderBy = { id: 'asc' } as const;
    return {
      companies: await prisma.company.findMany({ select, orderBy }),
      technicians: await prisma.technician.findMany({ select, orderBy }),
      jobs: await prisma.job.findMany({ select, orderBy }),
    };
  };

  const newJob = {
    companyId: FIXWELL_ID,
    reference: 'FW-9999',
    title: 'Constraint probe',
    trade: 'PLUMBING',
    customerName: 'Probe Person',
    address: '1 Probe Lane, Northbay',
    lat: 38.24,
    lng: -122.64,
    durationMinutes: 60,
  } as const;

  beforeAll(async () => {
    await seed(prisma, { now: NOW });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('holds the fixtures', async () => {
    await expect(counts()).resolves.toEqual(COUNTS);
  });

  it('schedules every job on the day of `now`, in working hours', async () => {
    const jobs = await prisma.job.findMany({
      where: { scheduledStart: { not: null } },
    });
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
      const start = job.scheduledStart?.toISOString() ?? '';
      expect(start.slice(0, 10)).toBe('2026-12-24');
      const hour = job.scheduledStart?.getUTCHours() ?? 0;
      expect(hour).toBeGreaterThanOrEqual(8);
      expect(hour).toBeLessThan(17);
    }
  });

  it('can be run again, giving the same rows', async () => {
    const before = await ids();
    await expect(seed(prisma, { now: NOW })).resolves.toEqual(COUNTS);
    await expect(counts()).resolves.toEqual(COUNTS);
    await expect(ids()).resolves.toEqual(before);
  });

  it('rejects a job pointing at another company’s technician', async () => {
    await expect(
      prisma.job.create({
        data: {
          ...newJob,
          companyId: HARBOURLINE_ID,
          status: 'ASSIGNED',
          technicianId: TECHNICIAN_IDS.fixwell.plumber,
        },
      }),
    ).rejects.toThrow(/jobs_technician_id_company_id_fkey|Foreign key/);
    await expect(counts()).resolves.toEqual(COUNTS);
  });

  // A cascade would hand the jobs, customers and all, to the other company.
  it('rejects moving a technician who has jobs to another company', async () => {
    const id = TECHNICIAN_IDS.fixwell.plumber;
    const jobsBefore = await prisma.job.findMany({
      where: { technicianId: id },
      orderBy: { id: 'asc' },
    });
    expect(jobsBefore.length).toBeGreaterThan(0);

    await expect(
      prisma.technician.update({
        where: { id },
        data: { companyId: HARBOURLINE_ID },
      }),
    ).rejects.toThrow(/jobs_technician_id_company_id_fkey/);

    await expect(
      prisma.job.findMany({
        where: { technicianId: id },
        orderBy: { id: 'asc' },
      }),
    ).resolves.toEqual(jobsBefore);
  });

  it('rejects a five-minute job', async () => {
    await expect(
      prisma.job.create({ data: { ...newJob, durationMinutes: 5 } }),
    ).rejects.toThrow(/jobs_duration_minutes_check/);
    await expect(counts()).resolves.toEqual(COUNTS);
  });

  it('rejects a technician without a trade', async () => {
    await expect(
      prisma.technician.update({
        where: { id: TECHNICIAN_IDS.fixwell.plumber },
        data: { trades: [] },
      }),
    ).rejects.toThrow(/technicians_trades_check/);
  });

  it('rejects a latitude off the globe', async () => {
    await expect(
      prisma.job.create({ data: { ...newJob, lat: 91 } }),
    ).rejects.toThrow(/jobs_lat_check/);
  });
});
