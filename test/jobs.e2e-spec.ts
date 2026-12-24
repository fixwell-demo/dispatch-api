import { setTimeout } from 'node:timers/promises';
import { ConflictException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request, { type Response } from 'supertest';
import { JobsService } from '../src/jobs/jobs.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { FIXWELL_ID, JOB_IDS, JOBS, TECHNICIAN_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';

const NOW = new Date('2026-12-24T10:00:00Z');
const fixwell = JOBS.filter((job) => job.companyId === FIXWELL_ID);
const at = (time: string) => `2026-12-24T${time}:00.000Z`;
const minutes = (time: string) => (Date.parse(at(time)) % 86_400_000) / 60_000;

const newJob = {
  reference: 'FW-2500',
  title: 'Replace radiator valve',
  trade: 'PLUMBING',
  customerName: 'Petra Lindell',
  address: '9 Sorrel Bank, Northbay',
  lat: 38.24,
  lng: -122.64,
  durationMinutes: 60,
};

interface Job {
  id: string;
  reference: string;
  status: string;
  trade: string;
  technician: { id: string; name: string } | null;
  scheduledStart: string | null;
}

interface Listed {
  data: Job[];
  total: number;
  limit: number;
  offset: number;
}

type Slug = 'fixwell' | 'harbourline';

describe('/jobs', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let headers: Record<Slug, Record<string, string>>;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    headers = {
      fixwell: await asCompany('fixwell'),
      harbourline: await asCompany('harbourline'),
    };
  });

  beforeEach(async () => {
    await seed(prisma, { now: NOW });
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const get = (path: string, slug: Slug = 'fixwell') =>
    http().get(path).set(headers[slug]);
  const post = (path: string, body: object, slug: Slug = 'fixwell') =>
    http().post(path).set(headers[slug]).send(body);
  const patch = (id: string, body: object, slug: Slug = 'fixwell') =>
    http().patch(`/jobs/${id}`).set(headers[slug]).send(body);
  const assign = (id: string, technicianId: string, slug: Slug = 'fixwell') =>
    post(`/jobs/${id}/assign`, { technicianId }, slug);
  const setStatus = (id: string, status: string, slug: Slug = 'fixwell') =>
    post(`/jobs/${id}/status`, { status }, slug);
  const list = async (query = '') => {
    const res = await get(`/jobs${query}`);
    expect(res.status).toBe(200);
    return res.body as Listed;
  };
  const jobRow = (id: string) => prisma.job.findUnique({ where: { id } });
  const technicianRow = (id: string) =>
    prisma.technician.findUniqueOrThrow({ where: { id } });

  const jobId = (reference: string) => {
    const job = JOBS.find((j) => j.reference === reference);
    if (!job) throw new Error(`No fixture job ${reference}`);
    return job.id;
  };
  // ASSIGNED jobs by what their technician is doing in the seed.
  const freeTechnicianJob = jobId('FW-1010'); // AVAILABLE
  const onJobTechnicianJob = jobId('FW-1003'); // ON_JOB with FW-1002
  const enRouteTechnicianJob = jobId('FW-1006'); // EN_ROUTE with FW-1005

  const own = JOB_IDS.fixwell;
  const foreignId = JOB_IDS.harbourline.unassigned;
  const tech = TECHNICIAN_IDS.fixwell;

  const references = (jobs: typeof fixwell) =>
    jobs
      .toSorted(
        (a, b) =>
          (a.startMinutes ?? Infinity) - (b.startMinutes ?? Infinity) ||
          a.reference.localeCompare(b.reference),
      )
      .map((job) => job.reference);

  describe('GET /jobs', () => {
    it('lists the company’s jobs by start, unscheduled last', async () => {
      const body = await list();
      expect(body).toMatchObject({ total: 20, limit: 20, offset: 0 });
      expect(body.data.map((job) => job.reference)).toEqual(
        references(fixwell),
      );
      expect(body.data.at(-1)?.scheduledStart).toBeNull();
    });

    it('pages, reporting the unpaged total', async () => {
      const body = await list('?limit=3&offset=3');
      expect(body).toMatchObject({ total: 20, limit: 3, offset: 3 });
      expect(body.data.map((job) => job.reference)).toEqual(
        references(fixwell).slice(3, 6),
      );
    });

    it.each([
      [
        'status=UNASSIGNED',
        fixwell.filter((job) => job.status === 'UNASSIGNED'),
      ],
      ['trade=CLEANING', fixwell.filter((job) => job.trade === 'CLEANING')],
      [
        `technicianId=${tech.plumber}`,
        fixwell.filter((job) => job.technicianId === tech.plumber),
      ],
      // `from` is included, `to` is not.
      [
        `from=${at('09:30')}&to=${at('13:00')}`,
        fixwell.filter(
          (job) =>
            job.startMinutes !== null &&
            job.startMinutes >= minutes('09:30') &&
            job.startMinutes < minutes('13:00'),
        ),
      ],
      [
        `from=${at('13:00')}`,
        fixwell.filter(
          (job) =>
            job.startMinutes !== null && job.startMinutes >= minutes('13:00'),
        ),
      ],
      [
        `to=${at('09:00')}`,
        fixwell.filter(
          (job) =>
            job.startMinutes !== null && job.startMinutes < minutes('09:00'),
        ),
      ],
    ])('filters by %s', async (query, expected) => {
      expect(expected.length).toBeGreaterThan(0);
      const body = await list(`?${query}`);
      expect(body.total).toBe(expected.length);
      expect(body.data.map((job) => job.reference)).toEqual(
        references(expected),
      );
    });

    it('finds nothing for another company’s technician', async () => {
      const body = await list(
        `?technicianId=${TECHNICIAN_IDS.harbourline.plumber}`,
      );
      expect(body).toMatchObject({ total: 0, data: [] });
    });

    it.each([
      'limit=0',
      'status=NOPE',
      'trade=NOPE',
      'technicianId=1',
      'from=2026-12-24',
      `from=${at('12:00')}&to=${at('11:00')}`,
      'foo=bar',
      `companyId=${FIXWELL_ID}`,
      'constructor=1',
    ])('rejects ?%s', async (query) => {
      await get(`/jobs?${query}`).expect(400);
    });
  });

  describe('GET /jobs/:id', () => {
    it('returns the job without the company id', async () => {
      const res = await get(`/jobs/${own.assigned}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: own.assigned,
        reference: 'FW-1003',
        title: 'Unblock bathroom drain',
        trade: 'PLUMBING',
        customerName: 'Sunniva Reed',
        address: '27 Lantern Weir Road, Northbay',
        location: { lat: 38.234, lng: -122.652 },
        status: 'ASSIGNED',
        technician: { id: tech.plumber, name: 'Tessa Marlowe' },
        scheduledStart: at('13:00'),
        durationMinutes: 60,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it('rejects an id that is not a UUID', async () => {
      await get('/jobs/1').expect(400);
    });

    it('hides another company’s job', async () => {
      const res = await get(`/jobs/${foreignId}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        statusCode: 404,
        message: 'Not found',
        error: 'Not Found',
      });
    });
  });

  describe('POST /jobs', () => {
    it('creates an unassigned job in the caller’s company', async () => {
      const res = await post('/jobs', {
        ...newJob,
        title: '  Replace radiator valve ',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        reference: 'FW-2500',
        title: 'Replace radiator valve',
        status: 'UNASSIGNED',
        technician: null,
        scheduledStart: null,
        location: { lat: 38.24, lng: -122.64 },
      });
      expect(res.body).not.toHaveProperty('companyId');
      expect((await list()).total).toBe(21);
    });

    it('takes a start time with an offset', async () => {
      const res = await post('/jobs', {
        ...newJob,
        scheduledStart: '2026-12-25T10:30:00+02:00',
      });
      expect(res.body).toMatchObject({
        scheduledStart: '2026-12-25T08:30:00.000Z',
      });
    });

    it.each([
      {},
      [newJob],
      { ...newJob, companyId: FIXWELL_ID },
      { ...newJob, status: 'ASSIGNED' },
      { ...newJob, technicianId: tech.plumber },
      { ...newJob, durationMinutes: 500 },
      { ...newJob, scheduledStart: '2026-02-30T09:00:00Z' },
    ])('rejects %j', async (body) => {
      await post('/jobs', body).expect(400);
      expect((await list()).total).toBe(20);
    });

    it('allows a reference once per company', async () => {
      await post('/jobs', newJob).expect(201);
      const again = await post('/jobs', newJob);
      expect(again.status).toBe(409);
      expect(again.body).toEqual({
        statusCode: 409,
        message: 'Already exists',
        error: 'Conflict',
      });
      await post('/jobs', newJob, 'harbourline').expect(201);
    });
  });

  describe('PATCH /jobs/:id', () => {
    it('changes only the given fields', async () => {
      const before = (await get(`/jobs/${own.assigned}`)).body as object;
      const res = await patch(own.assigned, {
        title: 'Clear drain',
        lat: 38.3,
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        ...before,
        title: 'Clear drain',
        location: { lat: 38.3, lng: -122.652 },
        updatedAt: expect.any(String),
      });
    });

    it('unschedules with a null start', async () => {
      const res = await patch(own.assigned, { scheduledStart: null });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ scheduledStart: null });
    });

    it('asks for a field', async () => {
      const res = await patch(own.assigned, {});
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        message:
          'Send at least one of: title, address, lat, lng, scheduledStart, durationMinutes',
      });
    });

    it.each([
      { title: null },
      { status: 'COMPLETED' },
      { technicianId: tech.plumber },
      { companyId: FIXWELL_ID },
    ])('rejects %j', async (body) => {
      await patch(own.assigned, body).expect(400);
    });

    it('refuses a completed or cancelled job', async () => {
      await setStatus(own.unassigned, 'CANCELLED').expect(200);
      for (const id of [own.completed, own.unassigned]) {
        const before = await jobRow(id);
        const res = await patch(id, { title: 'Too late' });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({
          message: 'A completed or cancelled job cannot be changed',
        });
        await expect(jobRow(id)).resolves.toEqual(before);
      }
    });

    it('cannot touch another company’s job', async () => {
      const before = await jobRow(foreignId);
      await patch(foreignId, { title: 'Taken over' }).expect(404);
      await expect(jobRow(foreignId)).resolves.toEqual(before);
    });
  });

  describe('POST /jobs/:id/assign', () => {
    // What the simulator asks for: somebody else's assignment stays.
    it('can be told to take unassigned jobs only', async () => {
      const jobs = app.get(JobsService);
      const before = await jobRow(own.assigned);
      await expect(
        jobs.assign(FIXWELL_ID, own.assigned, tech.plumberAppliance, {
          onlyIfUnassigned: true,
        }),
      ).rejects.toThrow(ConflictException);
      await expect(jobRow(own.assigned)).resolves.toEqual(before);

      await expect(
        jobs.assign(FIXWELL_ID, own.unassigned, tech.plumberAppliance, {
          onlyIfUnassigned: true,
        }),
      ).resolves.toMatchObject({ status: 'ASSIGNED' });
    });

    it('assigns a technician with the trade', async () => {
      const before = await technicianRow(tech.plumberAppliance);
      const res = await assign(own.unassigned, tech.plumberAppliance);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'ASSIGNED',
        technician: { id: tech.plumberAppliance, name: 'Jonah Penrose' },
      });
      await expect(technicianRow(tech.plumberAppliance)).resolves.toEqual(
        before,
      );
    });

    it('reassigns an assigned job', async () => {
      const res = await assign(own.assigned, tech.plumberAppliance);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'ASSIGNED',
        technician: { id: tech.plumberAppliance },
      });
    });

    it('does not take another company’s technician', async () => {
      const before = await jobRow(own.unassigned);
      const res = await assign(
        own.unassigned,
        TECHNICIAN_IDS.harbourline.plumber,
      );
      expect(res.status).toBe(404);
      await expect(jobRow(own.unassigned)).resolves.toEqual(before);
    });

    it('cannot touch another company’s job', async () => {
      const before = await jobRow(foreignId);
      await assign(foreignId, tech.plumber).expect(404);
      await expect(jobRow(foreignId)).resolves.toEqual(before);
    });

    it('requires the job’s trade', async () => {
      const before = await jobRow(own.unassigned);
      const res = await assign(own.unassigned, tech.electrician);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        message: 'Technician does not have the required trade',
      });
      await expect(jobRow(own.unassigned)).resolves.toEqual(before);
    });

    it.each(['completed', 'enRoute', 'inProgress'] as const)(
      'refuses the %s job',
      async (name) => {
        const before = await jobRow(own[name]);
        const res = await assign(own[name], tech.plumberAppliance);
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({
          message: 'Only an unassigned or assigned job can be assigned',
        });
        await expect(jobRow(own[name])).resolves.toEqual(before);
      },
    );

    it('rejects a bad body', async () => {
      await assign(own.unassigned, '1').expect(400);
      await post(`/jobs/${own.unassigned}/assign`, {}).expect(400);
    });
  });

  describe('POST /jobs/:id/status', () => {
    it('walks a job to completion, the technician following', async () => {
      for (const [status, technicianStatus] of [
        ['EN_ROUTE', 'EN_ROUTE'],
        ['IN_PROGRESS', 'ON_JOB'],
        ['COMPLETED', 'AVAILABLE'],
      ] as const) {
        const res = await setStatus(freeTechnicianJob, status);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ status });
        await expect(
          technicianRow(tech.applianceRepairer),
        ).resolves.toMatchObject({
          status: technicianStatus,
        });
      }
    });

    it('cancels an unassigned job, changing no technician', async () => {
      const technicians = () =>
        prisma.technician.findMany({ orderBy: { id: 'asc' } });
      const before = await technicians();
      const res = await setStatus(own.unassigned, 'CANCELLED');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'CANCELLED',
        technician: null,
      });
      await expect(technicians()).resolves.toEqual(before);
    });

    it('names the allowed statuses when it refuses one', async () => {
      const before = await jobRow(own.unassigned);
      const res = await setStatus(own.unassigned, 'EN_ROUTE');
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        message: 'Cannot change status from UNASSIGNED to EN_ROUTE',
        error: 'Conflict',
        allowed: ['CANCELLED'],
      });
      await expect(jobRow(own.unassigned)).resolves.toEqual(before);
    });

    it('allows nothing after completion', async () => {
      const technician = await technicianRow(tech.plumber);
      const res = await setStatus(own.completed, 'CANCELLED');
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ allowed: [] });
      await expect(technicianRow(tech.plumber)).resolves.toEqual(technician);
    });

    it.each(['ASSIGNED', 'UNASSIGNED', 'NOPE'])(
      'does not take %s as a target',
      async (status) => {
        await setStatus(own.assigned, status).expect(400);
      },
    );

    it('cannot touch another company’s job', async () => {
      const before = await jobRow(foreignId);
      await setStatus(foreignId, 'CANCELLED').expect(404);
      await expect(jobRow(foreignId)).resolves.toEqual(before);
    });

    it('leaves a busy technician alone when an assigned job is cancelled', async () => {
      const before = await technicianRow(tech.plumber);
      expect(before.status).toBe('ON_JOB');
      await setStatus(onJobTechnicianJob, 'CANCELLED').expect(200);
      await expect(technicianRow(tech.plumber)).resolves.toEqual(before);
    });

    it.each([
      ['in-progress', own.inProgress, tech.plumber],
      ['en-route', own.enRoute, tech.electrician],
    ])(
      'frees the technician of a cancelled %s job',
      async (_label, id, technicianId) => {
        await setStatus(id, 'CANCELLED').expect(200);
        await expect(technicianRow(technicianId)).resolves.toMatchObject({
          status: 'AVAILABLE',
        });
      },
    );

    const expectUnavailable = async (id: string, technicianId: string) => {
      const job = await jobRow(id);
      const technician = await technicianRow(technicianId);
      const res = await setStatus(id, 'EN_ROUTE');
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        message: 'Technician is not available',
        error: 'Conflict',
      });
      await expect(jobRow(id)).resolves.toEqual(job);
      await expect(technicianRow(technicianId)).resolves.toEqual(technician);
    };

    it('does not start a job while the technician is on another', async () => {
      await expectUnavailable(onJobTechnicianJob, tech.plumber);
    });

    it('does not start a job while the technician drives to another', async () => {
      await expectUnavailable(enRouteTechnicianJob, tech.electrician);
    });

    it('does not start a job whose trade the technician has lost', async () => {
      const id = own.unassigned;
      const technicianId = tech.plumberAppliance;
      const setTrades = (trades: string[]) =>
        http()
          .patch(`/technicians/${technicianId}`)
          .set(headers.fixwell)
          .send({ trades })
          .expect(200);
      await assign(id, technicianId).expect(200);
      await setTrades(['APPLIANCE_REPAIR']);
      const job = await jobRow(id);
      const technician = await technicianRow(technicianId);

      const res = await setStatus(id, 'EN_ROUTE');
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        message: 'Technician does not have the required trade',
        error: 'Conflict',
      });
      await expect(jobRow(id)).resolves.toEqual(job);
      await expect(technicianRow(technicianId)).resolves.toEqual(technician);

      await setTrades(['PLUMBING', 'APPLIANCE_REPAIR']);
      await setStatus(id, 'EN_ROUTE').expect(200);
    });

    it('does not start the job of an off-duty technician', async () => {
      // Assigning is planning, so it is allowed.
      await assign(own.unassigned, tech.offDuty).expect(200);
      await expectUnavailable(own.unassigned, tech.offDuty);
    });

    it('starts only one of two jobs of a technician at once', async () => {
      for (let round = 0; round < 5; round += 1) {
        await seed(prisma, { now: NOW });
        await assign(own.unassigned, tech.plumberAppliance).expect(200);
        const ids = [own.unassigned, jobId('FW-1011')];
        const answers = await Promise.all(
          ids.map((id) => setStatus(id, 'EN_ROUTE')),
        );
        const codes = answers
          .map((res) => res.status)
          .toSorted((a, b) => a - b);
        expect(codes).toEqual([200, 409]);
        await expect(
          prisma.job.count({
            where: {
              technicianId: tech.plumberAppliance,
              status: 'EN_ROUTE',
            },
          }),
        ).resolves.toBe(1);
      }
    });

    it('lets only one of two competing changes through', async () => {
      for (let round = 0; round < 5; round += 1) {
        await seed(prisma, { now: NOW });
        const answers = await Promise.all([
          setStatus(own.inProgress, 'COMPLETED'),
          setStatus(own.inProgress, 'CANCELLED'),
        ]);
        const codes = answers
          .map((res) => res.status)
          .toSorted((a, b) => a - b);
        expect(codes).toEqual([200, 409]);
        const winner = answers[0]?.status === 200 ? 'COMPLETED' : 'CANCELLED';
        await expect(jobRow(own.inProgress)).resolves.toMatchObject({
          status: winner,
        });
        await expect(technicianRow(tech.plumber)).resolves.toMatchObject({
          status: 'AVAILABLE',
        });
      }
    });

    it('stays consistent when a job is started and cancelled at once', async () => {
      for (let round = 0; round < 10; round += 1) {
        await seed(prisma, { now: NOW });
        const [start, cancel] = await Promise.all([
          setStatus(freeTechnicianJob, 'EN_ROUTE'),
          setStatus(freeTechnicianJob, 'CANCELLED'),
        ]);
        const job = await jobRow(freeTechnicianJob);
        const technician = await technicianRow(tech.applianceRepairer);
        if (cancel.status === 200) {
          // Cancelled before the start, or after it.
          expect([200, 409]).toContain(start.status);
          expect(job?.status).toBe('CANCELLED');
          expect(technician.status).toBe('AVAILABLE');
        } else {
          expect([start.status, cancel.status]).toEqual([200, 409]);
          expect(job?.status).toBe('EN_ROUTE');
          expect(technician.status).toBe('EN_ROUTE');
        }
      }
    });

    it('stays consistent when a job is reassigned as it starts', async () => {
      for (let round = 0; round < 10; round += 1) {
        await seed(prisma, { now: NOW });
        const [reassign, start] = await Promise.all([
          assign(freeTechnicianJob, tech.plumberAppliance),
          setStatus(freeTechnicianJob, 'EN_ROUTE'),
        ]);
        expect(start.status).toBe(200);
        expect([200, 409]).toContain(reassign.status);
        const [driver, other] =
          reassign.status === 200
            ? [tech.plumberAppliance, tech.applianceRepairer]
            : [tech.applianceRepairer, tech.plumberAppliance];
        await expect(jobRow(freeTechnicianJob)).resolves.toMatchObject({
          status: 'EN_ROUTE',
          technicianId: driver,
        });
        await expect(technicianRow(driver)).resolves.toMatchObject({
          status: 'EN_ROUTE',
        });
        await expect(technicianRow(other)).resolves.toMatchObject({
          status: 'AVAILABLE',
        });
      }
    });

    // Holds the job's row while the request reads the old status and waits to
    // write, then commits the other change under it.
    const whileJobStarts = async (send: () => PromiseLike<Response>) => {
      let pending: Promise<Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.job.update({
          where: { id: freeTechnicianJob },
          data: { status: 'EN_ROUTE' },
        });
        pending = Promise.resolve(send());
        await setTimeout(500);
      });
      if (!pending) throw new Error('No request was sent');
      return pending;
    };

    it('says so when the job changed while the request ran', async () => {
      const res = await whileJobStarts(() =>
        setStatus(freeTechnicianJob, 'CANCELLED'),
      );
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        message: 'The job changed meanwhile, try again',
        allowed: ['IN_PROGRESS', 'CANCELLED'],
      });
    });

    it('does not reassign a job that started while the request ran', async () => {
      const res = await whileJobStarts(() =>
        assign(freeTechnicianJob, tech.plumberAppliance),
      );
      expect(res.status).toBe(409);
      await expect(jobRow(freeTechnicianJob)).resolves.toMatchObject({
        status: 'EN_ROUTE',
        technicianId: tech.applianceRepairer,
      });
    });
  });

  describe('without a company', () => {
    it.each([
      ['get', '/jobs'],
      ['get', `/jobs/${own.assigned}`],
      ['post', '/jobs'],
      ['patch', `/jobs/${own.assigned}`],
      ['post', `/jobs/${own.assigned}/assign`],
      ['post', `/jobs/${own.assigned}/status`],
    ] as const)('%s %s is 401', async (method, path) => {
      await http()[method](path).expect(401);
    });
  });
});
