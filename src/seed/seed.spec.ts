import {
  COMPANIES,
  FIXWELL_ID,
  HARBOURLINE_ID,
  JOBS,
  TECHNICIANS,
  type JobFixture,
} from './data.js';

const PHONE = /^555-01\d\d$/;

const techniciansById = new Map(TECHNICIANS.map((t) => [t.id, t]));
const jobsOf = (companyId: string) =>
  JOBS.filter((job) => job.companyId === companyId);

function expectInNorthbay(lat: number, lng: number): void {
  expect(lat).toBeGreaterThanOrEqual(38.2);
  expect(lat).toBeLessThanOrEqual(38.29);
  expect(lng).toBeGreaterThanOrEqual(-122.7);
  expect(lng).toBeLessThanOrEqual(-122.58);
}

describe('seed fixtures', () => {
  it('has 2 companies, 11 technicians and 26 jobs', () => {
    expect(COMPANIES.map((c) => c.slug)).toEqual(['fixwell', 'harbourline']);
    expect(TECHNICIANS).toHaveLength(11);
    expect(JOBS).toHaveLength(26);
    expect(TECHNICIANS.filter((t) => t.companyId === FIXWELL_ID)).toHaveLength(
      8,
    );
    expect(
      TECHNICIANS.filter((t) => t.companyId === HARBOURLINE_ID),
    ).toHaveLength(3);
    expect(jobsOf(FIXWELL_ID)).toHaveLength(20);
    expect(jobsOf(HARBOURLINE_ID)).toHaveLength(6);
  });

  it('covers all four trades at Fixwell', () => {
    const trades = new Set(
      TECHNICIANS.filter((t) => t.companyId === FIXWELL_ID).flatMap(
        (t) => t.trades,
      ),
    );
    expect([...trades].sort()).toEqual([
      'APPLIANCE_REPAIR',
      'CLEANING',
      'ELECTRICAL',
      'PLUMBING',
    ]);
  });

  it('uses fixed, unique ids', () => {
    const ids = [...COMPANIES, ...TECHNICIANS, ...JOBS].map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });

  it('uses only example.com emails and 555-01xx phones', () => {
    for (const technician of TECHNICIANS) {
      expect(technician.email).toMatch(/^[a-z.]+@example\.com$/);
      expect(technician.phone).toMatch(PHONE);
    }
  });

  it('places everything inside Northbay', () => {
    for (const technician of TECHNICIANS) {
      expectInNorthbay(technician.baseLat, technician.baseLng);
      expect(technician.lat === null).toBe(technician.lng === null);
      if (technician.lat !== null && technician.lng !== null) {
        expectInNorthbay(technician.lat, technician.lng);
      }
    }
    for (const job of JOBS) {
      expectInNorthbay(job.lat, job.lng);
      expect(job.address).toMatch(/, Northbay$/);
    }
  });

  // About 100 m: a point must not single out a building.
  it('keeps every coordinate on a three-decimal grid', () => {
    const points = [
      ...TECHNICIANS.flatMap((t) => [
        [t.lat, t.lng],
        [t.baseLat, t.baseLng],
      ]),
      ...JOBS.map((job) => [job.lat, job.lng]),
    ];
    for (const value of points.flat()) {
      if (value !== null) expect(Number(value.toFixed(3))).toBe(value);
    }
    expect(points).not.toContainEqual([38.232, -122.637]);
  });

  it('numbers job references uniquely per company', () => {
    for (const [companyId, pattern] of [
      [FIXWELL_ID, /^FW-1\d{3}$/],
      [HARBOURLINE_ID, /^HL-2\d{3}$/],
    ] as const) {
      const references = jobsOf(companyId).map((job) => job.reference);
      expect(new Set(references).size).toBe(references.length);
      for (const reference of references) expect(reference).toMatch(pattern);
    }
  });

  it('assigns jobs only to a technician of the company with the trade', () => {
    for (const job of JOBS.filter((j) => j.technicianId !== null)) {
      const technician = techniciansById.get(job.technicianId ?? '');
      expect(technician?.companyId).toBe(job.companyId);
      expect(technician?.trades).toContain(job.trade);
    }
  });

  it('leaves about a third of the jobs unassigned and unscheduled', () => {
    const unassigned = JOBS.filter((job) => job.technicianId === null);
    expect(unassigned.length).toBeGreaterThanOrEqual(7);
    expect(unassigned.length).toBeLessThanOrEqual(10);
    for (const job of JOBS) {
      const isUnassigned = job.technicianId === null;
      expect(job.status === 'UNASSIGNED').toBe(isUnassigned);
      expect(job.startMinutes === null).toBe(isUnassigned);
    }
  });

  it('schedules inside 08:00 to 17:00 without double booking', () => {
    const booked = JOBS.filter(
      (job): job is JobFixture & { startMinutes: number } =>
        job.startMinutes !== null,
    ).sort((a, b) => a.startMinutes - b.startMinutes);
    const busyUntil = new Map<string, number>();
    for (const job of booked) {
      const end = job.startMinutes + job.durationMinutes;
      expect(job.startMinutes).toBeGreaterThanOrEqual(8 * 60);
      expect(end).toBeLessThanOrEqual(17 * 60);
      const technicianId = job.technicianId ?? '';
      expect(job.startMinutes).toBeGreaterThanOrEqual(
        busyUntil.get(technicianId) ?? 0,
      );
      busyUntil.set(technicianId, end);
    }
  });

  it('keeps technician statuses consistent with their jobs', () => {
    expect(JOBS.map((job) => job.status)).toEqual(
      expect.arrayContaining(['IN_PROGRESS', 'COMPLETED', 'EN_ROUTE']),
    );
    for (const technician of TECHNICIANS) {
      const statuses = JOBS.filter(
        (job) => job.technicianId === technician.id,
      ).map((job) => job.status);
      const active = statuses.filter(
        (s) => s === 'IN_PROGRESS' || s === 'EN_ROUTE',
      );
      expect(active.length).toBeLessThanOrEqual(1);
      expect(technician.status === 'ON_JOB').toBe(active[0] === 'IN_PROGRESS');
      expect(technician.status === 'EN_ROUTE').toBe(active[0] === 'EN_ROUTE');
      if (technician.status === 'OFF_DUTY') {
        expect(statuses.filter((s) => s !== 'COMPLETED')).toEqual([]);
      }
    }
  });
});
