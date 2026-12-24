import { jest } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { EventBus } from '../src/events/event-bus.js';
import type { DomainEvent } from '../src/events/domain-events.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeRoutingProvider } from '../src/routing/fake-routing.provider.js';
import {
  ROUTING_PROVIDER,
  type RoutingProvider,
} from '../src/routing/routing-provider.js';
import { Clock } from '../src/scheduling/clock.js';
import {
  FIXWELL_ID,
  JOB_IDS,
  JOBS,
  TECHNICIAN_IDS,
  TECHNICIANS,
} from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp, resetRateLimits } from './helpers/app.js';

const NOW = new Date('2026-12-24T10:00:00Z');
const AFTER = '2026-12-25T00:00:00Z';
const START = '2026-12-25T10:00:00.000Z';

interface Slot {
  technician: { id: string; name: string };
  start: string;
  end: string;
  driveMinutesBefore: number;
  comingFrom: string;
}

interface Proposals {
  job: { id: string; reference: string };
  estimated: boolean;
  slots: Slot[];
}

const jobId = (reference: string) => {
  const job = JOBS.find((j) => j.reference === reference);
  if (!job) throw new Error(`No fixture job ${reference}`);
  return job.id;
};

const tech = TECHNICIAN_IDS.fixwell;
/** FW-1014, plumbing, 45 minutes. */
const job = JOB_IDS.fixwell.unassigned;
/** FW-1018, plumbing, 60 minutes. */
const otherJob = jobId('FW-1018');
const GONE = 'The slot is no longer free';

const minutesBetween = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 60_000;

describe('scheduling', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let headers: Record<string, string>;
  let now = NOW;

  beforeAll(async () => {
    jest.spyOn(Clock.prototype, 'now').mockImplementation(() => now);
    ({ app, prisma } = await createTestApp());
    headers = await asCompany('fixwell');
  });

  beforeEach(async () => {
    now = NOW;
    resetRateLimits(app);
    await seed(prisma, { now: NOW });
  });

  afterEach(() => {
    // A spy a failed test left behind would answer for the ones after it.
    jest.spyOn(FakeRoutingProvider.prototype, 'durations').mockRestore();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  const http = () => request(app.getHttpServer());
  const slots = (id: string, query = `?after=${AFTER}&limit=10`) =>
    http().get(`/jobs/${id}/slots${query}`).set(headers);
  const proposals = async (id: string, query?: string) => {
    const res = await slots(id, query).expect(200);
    return res.body as Proposals;
  };
  const book = (id: string, technicianId: string, start = START) =>
    http()
      .post(`/jobs/${id}/schedule`)
      .set(headers)
      .send({ technicianId, start });
  const jobRow = (id: string) =>
    prisma.job.findUniqueOrThrow({ where: { id } });
  const conflict = async (res: request.Test) => {
    const { body } = await res.expect(409);
    expect(body).toEqual({ statusCode: 409, message: GONE, error: 'Conflict' });
  };

  describe('GET /jobs/:id/slots', () => {
    const plumbers = TECHNICIANS.filter(
      (t) =>
        t.companyId === FIXWELL_ID &&
        t.trades.includes('PLUMBING') &&
        t.status !== 'OFF_DUTY',
    ).map((t) => t.id);

    it('proposes only this company’s qualified technicians on duty', async () => {
      const body = await proposals(job);
      expect(body.job).toEqual({ id: job, reference: 'FW-1014' });
      expect(body.estimated).toBe(true);
      expect(
        body.slots
          .map((s) => s.technician.id)
          .toSorted((a, b) => String(a).localeCompare(String(b))),
      ).toEqual(
        plumbers.toSorted((a, b) => String(a).localeCompare(String(b))),
      );
      for (const slot of body.slots) {
        expect(slot.start >= AFTER).toBe(true);
        expect(minutesBetween(slot.start, slot.end)).toBe(45);
        expect(slot.comingFrom).toBe('BASE');
        expect(slot.driveMinutesBefore).toBeGreaterThan(0);
      }
    });

    it('proposes from the positions and jobs of today by default', async () => {
      const { slots: found } = await proposals(job, '');
      expect(found).toHaveLength(2);
      for (const slot of found)
        expect(slot.start >= NOW.toISOString()).toBe(true);
      // Tessa has a job under way; Jonah is free until his job at 12:00.
      const jonah = found.find(
        (s) => s.technician.id === tech.plumberAppliance,
      );
      expect(jonah?.comingFrom).toBe('CURRENT_POSITION');
    });

    it('treats a past `after` as now', async () => {
      const past = await proposals(job, '?after=2020-01-01T00:00:00Z');
      expect(past).toEqual(await proposals(job, ''));
    });

    it('gives `limit` proposals', async () => {
      const body = await proposals(job, `?after=${AFTER}&limit=1`);
      expect(body.slots).toHaveLength(1);
    });

    it.each([
      'limit=0',
      'limit=11',
      'after=2027-02-01T00:00:00Z',
      'after=soon',
    ])('answers 400 for %s', async (query) => {
      await slots(job, `?${query}`).expect(400);
    });

    it.each([
      JOB_IDS.harbourline.unassigned,
      '0193f000-0000-7000-8000-00000000ffff',
    ])('answers 404 for job %s', async (id) => {
      await slots(id).expect(404);
    });

    it.each(['COMPLETED', 'CANCELLED', 'EN_ROUTE', 'IN_PROGRESS'] as const)(
      'answers 409 for a %s job',
      async (status) => {
        await prisma.job.update({ where: { id: job }, data: { status } });
        await slots(job).expect(409);
      },
    );

    it('gives an empty list when nobody qualifies', async () => {
      await prisma.technician.updateMany({
        where: { companyId: FIXWELL_ID, trades: { has: 'PLUMBING' } },
        data: { status: 'OFF_DUTY' },
      });
      await expect(proposals(job)).resolves.toMatchObject({ slots: [] });
    });

    it('passes on that the drive times are estimates or not', async () => {
      const spy = jest
        .spyOn(FakeRoutingProvider.prototype, 'durations')
        .mockImplementation((origins, destinations) =>
          Promise.resolve({
            seconds: origins.map(() => destinations.map(() => 600)),
            estimated: false,
          }),
        );
      // Places no other test asks about, so that the cache has none of them:
      // no work to drive to, and the job moved.
      await prisma.job.updateMany({
        where: { companyId: FIXWELL_ID, id: { not: job } },
        data: { status: 'COMPLETED' },
      });
      await prisma.job.update({ where: { id: job }, data: { lat: 38.3 } });
      await expect(proposals(job)).resolves.toMatchObject({
        estimated: false,
      });
      spy.mockRestore();
    });
  });

  describe('the jobs loaded for a search', () => {
    it('takes the overdue ones, and leaves out those past the horizon', async () => {
      const booked = (reference: string, lat: number, start: string) =>
        prisma.job.update({
          where: { id: jobId(reference) },
          data: {
            status: 'ASSIGNED',
            technicianId: tech.plumber,
            scheduledStart: new Date(start),
            lat,
          },
        });
      await booked('FW-1015', 38.3111, '2026-12-23T09:00:00Z');
      await booked('FW-1016', 38.3222, '2027-01-01T09:00:00Z');
      await booked('FW-1017', 38.3333, '2026-12-31T16:00:00Z');
      await booked('FW-1019', 38.3444, '2026-12-24T07:00:00Z');
      // Overdue, so still to be done: FW-1015 of yesterday.
      // Started, however long ago it was to start.
      await booked('FW-1018', 38.3555, '2026-12-23T09:00:00Z');
      await prisma.job.update({
        where: { id: otherJob },
        data: { status: 'IN_PROGRESS' },
      });
      const asked = jest.spyOn(
        app.get<RoutingProvider>(ROUTING_PROVIDER),
        'durations',
      );
      await proposals(job);
      const places = asked.mock.calls.flat(2).map(({ lat }) => lat);
      asked.mockRestore();
      // From today to 7 days from the day of `after`, the 25th.
      expect(places).toEqual(
        expect.arrayContaining([38.3111, 38.3333, 38.3444, 38.3555]),
      );
      expect(places).not.toContain(38.3222);
    });
  });

  describe('work not done yet', () => {
    // FW-1011 and FW-1012 aside, nothing of Jonah's takes time today.
    const who = tech.plumberAppliance;
    /** The job asked about is where the technician is, so only work shows. */
    const HERE = { lat: 38.239, lng: -122.681 };
    const theirs = async () =>
      (await proposals(job, '')).slots.find((s) => s.technician.id === who);
    const pending = (
      reference: string,
      data: { status: 'ASSIGNED' | 'EN_ROUTE'; lat: number; lng: number },
    ) =>
      prisma.job.update({
        where: { id: jobId(reference) },
        data: {
          ...data,
          technicianId: who,
          scheduledStart: null,
          durationMinutes: 60,
        },
      });
    const minutes = async (
      from: { lat: number; lng: number },
      to: { lat: number; lng: number },
    ) =>
      ((await new FakeRoutingProvider().durations([from], [to]))
        .seconds[0]?.[0] ?? 0) / 60;

    beforeEach(async () => {
      await prisma.job.update({ where: { id: job }, data: HERE });
      await prisma.job.updateMany({
        where: { technicianId: who },
        data: { status: 'COMPLETED' },
      });
    });

    it('is proposed after an assigned job with no planned start', async () => {
      const away = { lat: 38.339, lng: -122.681 };
      await pending('FW-1018', { status: 'ASSIGNED', ...away });
      const drive = await minutes(HERE, away);
      const slot = await theirs();
      expect(slot?.comingFrom).toBe('PREVIOUS_JOB');
      // 5 minutes of lead, there, the job, and back.
      const earliest = 5 + drive + 60 + (await minutes(away, HERE));
      const found = minutesBetween(NOW.toISOString(), slot?.start ?? '');
      expect(found).toBeGreaterThanOrEqual(earliest);
      expect(found).toBeLessThan(earliest + 5);
      await conflict(book(job, who, '2026-12-24T11:00:00.000Z'));
      await book(job, who, slot?.start).expect(200);
    });

    it('counts the drive still ahead of one on the way', async () => {
      // About 30 minutes north of where they are.
      const away = { lat: 38.377, lng: -122.681 };
      await pending('FW-1018', { status: 'EN_ROUTE', ...away });
      const drive = await minutes(HERE, away);
      expect(drive).toBeGreaterThan(28);
      expect(drive).toBeLessThan(33);
      const slot = await theirs();
      expect(
        minutesBetween(NOW.toISOString(), slot?.start ?? ''),
      ).toBeGreaterThanOrEqual(drive + 60 + (await minutes(away, HERE)));
      await conflict(book(job, who, '2026-12-24T11:30:00.000Z'));
    });

    it('stacks an overdue job before one with no planned start', async () => {
      await pending('FW-1018', { status: 'ASSIGNED', ...HERE });
      await pending('FW-1019', { status: 'ASSIGNED', ...HERE });
      await prisma.job.update({
        where: { id: jobId('FW-1019') },
        data: { scheduledStart: new Date('2026-12-23T09:00:00Z') },
      });
      expect((await theirs())?.start).toBe('2026-12-24T12:05:00.000Z');
    });

    it('still has to do a job planned hours ago far away', async () => {
      await prisma.technician.update({
        where: { id: who },
        data: { lat: null, lng: null },
      });
      const away = { lat: 38.6, lng: -122.681 };
      await pending('FW-1018', { status: 'ASSIGNED', ...away });
      await prisma.job.update({
        where: { id: jobId('FW-1018') },
        data: {
          scheduledStart: new Date('2026-12-24T09:00:00Z'),
          durationMinutes: 30,
        },
      });
      now = new Date('2026-12-24T14:47:00Z');
      const base = await prisma.technician.findUniqueOrThrow({
        where: { id: who },
        select: { baseLat: true, baseLng: true },
      });
      const there = await minutes(
        { lat: base.baseLat, lng: base.baseLng },
        away,
      );
      const earliest = 5 + there + 30 + (await minutes(away, HERE));
      const slot = await theirs();
      const start = slot?.start ?? '';
      // Today if it still fits the working day, else tomorrow morning.
      expect(minutesBetween(now.toISOString(), start)).toBeGreaterThanOrEqual(
        earliest,
      );
    });
  });

  describe('the drive times asked for', () => {
    const asked = async (query: string) => {
      const spy = jest.spyOn(
        app.get<RoutingProvider>(ROUTING_PROVIDER),
        'durations',
      );
      await proposals(job, query);
      const calls = [...spy.mock.calls];
      spy.mockRestore();
      expect(calls.length).toBeLessThanOrEqual(2);
      return calls.flat(2);
    };
    const move = (lat: number) =>
      prisma.technician.update({
        where: { id: tech.plumberAppliance },
        data: { lat, lng: -122.6814 },
      });

    it('asks about live positions on a grid of 3 decimals', async () => {
      await move(38.2701);
      const first = await asked('');
      await move(38.2703);
      await expect(asked('')).resolves.toEqual(first);
      expect(first).toContainEqual({ lat: 38.27, lng: -122.681 });
    });

    it('leaves live positions out when the search starts later', async () => {
      await move(38.2901);
      const places = await asked(`?after=${AFTER}`);
      expect(places.map((p) => p.lat)).not.toContain(38.29);
    });
  });

  describe('POST /jobs/:id/schedule', () => {
    it('assigns and schedules the first proposal and announces it', async () => {
      const [slot] = (await proposals(job)).slots;
      if (!slot) throw new Error('no slot');
      const events: DomainEvent[] = [];
      const subscription = app
        .get(EventBus)
        .subscribe((event) => void events.push(event));
      const res = await book(job, slot.technician.id, slot.start).expect(200);
      subscription.unsubscribe();

      expect(res.body).toMatchObject({
        id: job,
        status: 'ASSIGNED',
        technician: slot.technician,
        scheduledStart: slot.start,
      });
      expect(events).toEqual([
        {
          type: 'job.status_changed',
          companyId: FIXWELL_ID,
          origin: 'api',
          job: {
            id: job,
            reference: 'FW-1014',
            status: 'ASSIGNED',
            technicianId: slot.technician.id,
          },
          at: expect.any(String),
        },
      ]);
    });

    it('refuses the same booking again, and an overlapping one', async () => {
      await book(job, tech.plumber).expect(200);
      await conflict(book(job, tech.plumber));
      await conflict(book(otherJob, tech.plumber, '2026-12-25T10:30:00Z'));
      await expect(jobRow(otherJob)).resolves.toMatchObject({
        status: 'UNASSIGNED',
        technicianId: null,
        scheduledStart: null,
      });
    });

    it('moves a booked job, its own time not counting', async () => {
      await book(job, tech.plumber).expect(200);
      await book(job, tech.plumber, '2026-12-25T10:15:00Z').expect(200);
      await book(job, tech.plumberAppliance).expect(200);
      await expect(jobRow(job)).resolves.toMatchObject({
        technicianId: tech.plumberAppliance,
        scheduledStart: new Date(START),
      });
    });

    it.each([
      ['two jobs', otherJob],
      ['one job', job],
    ])(
      'lets one of two racing bookings of %s through',
      async (_label, second) => {
        for (let round = 0; round < 5; round++) {
          await seed(prisma, { now: NOW });
          const results = await Promise.all([
            book(job, tech.plumber),
            book(second, tech.plumber),
          ]);
          expect(
            results
              .map((r) => r.status)
              .toSorted((a, b) => String(a).localeCompare(String(b))),
          ).toEqual([200, 409]);
          await expect(
            prisma.job.count({
              where: {
                technicianId: tech.plumber,
                scheduledStart: new Date(START),
              },
            }),
          ).resolves.toBe(1);
        }
      },
    );

    it('lets two racing bookings at different times both through', async () => {
      const results = await Promise.all([
        book(job, tech.plumber),
        book(otherJob, tech.plumber, '2026-12-25T14:00:00Z'),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
    });

    it('proposes around a booked job, counting the drive from it', async () => {
      await book(job, tech.plumber).expect(200);
      const query = '?after=2026-12-25T10:00:00Z&limit=10';
      const next = (await proposals(otherJob, query)).slots.find(
        (s) => s.technician.id === tech.plumber,
      );
      if (!next) throw new Error('no slot');
      expect(next.comingFrom).toBe('PREVIOUS_JOB');
      expect(next.driveMinutesBefore).toBeGreaterThan(0);
      // The booked job ends at 10:45.
      expect(
        minutesBetween('2026-12-25T10:45:00Z', next.start),
      ).toBeGreaterThanOrEqual(next.driveMinutesBefore - 1);
    });

    const later = (start: string, minutes: number) =>
      new Date(Date.parse(start) + minutes * 60_000).toISOString();
    /** Whole minutes from `job` to `otherJob` and back, as the API counts. */
    const drivesBetweenJobs = async () => {
      const places = await Promise.all([jobRow(job), jobRow(otherJob)]);
      const { seconds } = await new FakeRoutingProvider().durations(
        places,
        places,
      );
      const there = seconds[0]?.[1] ?? 0;
      const back = seconds[1]?.[0] ?? 0;
      expect(Math.min(there, back)).toBeGreaterThan(300);
      return { there, back };
    };
    /** Seconds, up to the next 5 minute boundary, in minutes. */
    const onStep = (seconds: number) => Math.ceil(seconds / 300) * 5;

    it('refuses a start the drive from the booked job does not reach', async () => {
      await book(job, tech.plumber).expect(200); // 10:00 to 10:45
      const end = later(START, 45);
      const { there } = await drivesBetweenJobs();
      const firstFit = later(end, onStep(there));
      await conflict(book(otherJob, tech.plumber, end));
      await conflict(book(otherJob, tech.plumber, later(firstFit, -5)));
      await book(otherJob, tech.plumber, firstFit).expect(200);
    });

    it('refuses an end the drive to the booked job does not allow', async () => {
      await book(job, tech.plumber).expect(200); // 10:00
      const { back } = await drivesBetweenJobs();
      // The other job takes 60 minutes.
      const touching = later(START, -60);
      const lastFit = later(touching, -onStep(back));
      await conflict(book(otherJob, tech.plumber, touching));
      await conflict(book(otherJob, tech.plumber, later(lastFit, 5)));
      await book(otherJob, tech.plumber, lastFit).expect(200);
    });

    it.each([
      // Where the job is, is where they are: no drive, so only the lead shows.
      [
        'an idle technician',
        tech.plumberAppliance,
        { lat: 38.239, lng: -122.681 },
        '2026-12-24T10:05:00.000Z',
      ],
      // Their job of 90 minutes is under way, at the same place as this one.
      [
        'a technician on a job',
        tech.plumber,
        { lat: 38.251, lng: -122.642 },
        '2026-12-24T11:35:00.000Z',
      ],
    ])(
      'can still book a proposal for %s 4 minutes later',
      async (_label, technicianId, place, expected) => {
        await prisma.job.update({ where: { id: job }, data: place });
        const slot = (await proposals(job, '')).slots.find(
          (s) => s.technician.id === technicianId,
        );
        expect(slot?.start).toBe(expected);
        now = new Date('2026-12-24T10:04:00Z');
        await book(job, technicianId, expected).expect(200);
      },
    );

    it('can book what is proposed from 30 days ahead', async () => {
      const query = '?after=2027-01-23T10:00:00Z';
      const [slot] = (await proposals(job, query)).slots;
      if (!slot) throw new Error('no slot');
      await book(job, slot.technician.id, slot.start).expect(200);
    });

    it.each([
      ['a technician without the trade', tech.electrician, START],
      ['a technician off duty', tech.offDuty, START],
      ['a start in the past', tech.plumber, '2026-12-24T09:00:00Z'],
      ['a start outside the working day', tech.plumber, '2026-12-25T19:00:00Z'],
      // FW-1011 is at 12:00 today.
      ['a start on another job', tech.plumberAppliance, '2026-12-24T12:00:00Z'],
    ])('answers 409 for %s', async (_label, technicianId, start) => {
      await conflict(book(job, technicianId, start));
      await expect(jobRow(job)).resolves.toMatchObject({
        status: 'UNASSIGNED',
        technicianId: null,
      });
    });

    it('answers 409 for a job that is finished', async () => {
      await conflict(book(JOB_IDS.fixwell.completed, tech.plumber));
    });

    it.each([
      ['another company’s job', JOB_IDS.harbourline.unassigned, tech.plumber],
      ['another company’s technician', job, TECHNICIAN_IDS.harbourline.plumber],
    ])('answers 404 for %s', async (_label, id, technicianId) => {
      const before = await jobRow(id);
      await book(id, technicianId).expect(404);
      await expect(jobRow(id)).resolves.toEqual(before);
    });

    it.each([
      { start: START },
      { technicianId: tech.plumber },
      { technicianId: tech.plumber, start: '2026-12-25T10:01:00Z' },
      { technicianId: tech.plumber, start: '2027-02-01T10:00:00Z' },
      { technicianId: tech.plumber, start: START, companyId: FIXWELL_ID },
    ])('answers 400 for %j', async (body) => {
      await http()
        .post(`/jobs/${job}/schedule`)
        .set(headers)
        .send(body)
        .expect(400);
    });

    it('refuses a read-only token', async () => {
      const readOnly = await asCompany('fixwell', {
        scopes: ['dispatch:read'],
      });
      await http()
        .post(`/jobs/${job}/schedule`)
        .set(readOnly)
        .send({ technicianId: tech.plumber, start: START })
        .expect(403);
    });
  });
});
