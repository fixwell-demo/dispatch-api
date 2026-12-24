import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import {
  FIXWELL_ID,
  JOB_IDS,
  TECHNICIAN_IDS,
  TECHNICIANS,
} from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';

const fixwell = TECHNICIANS.filter((t) => t.companyId === FIXWELL_ID);
const names = fixwell.map((t) => t.name).sort((a, b) => a.localeCompare(b));

const newTechnician = {
  name: 'Maria Holt',
  email: 'maria.holt@example.com',
  phone: '555-0150',
  trades: ['PLUMBING', 'CLEANING'],
  baseLat: 38.24,
  baseLng: -122.64,
};

interface Listed {
  data: { id: string; name: string; status: string; trades: string[] }[];
  total: number;
  limit: number;
  offset: number;
}

type Slug = 'fixwell' | 'harbourline' | 'nobody';

describe('/technicians', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let headers: Record<Slug, Record<string, string>>;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    headers = {
      fixwell: await asCompany('fixwell'),
      harbourline: await asCompany('harbourline'),
      nobody: await asCompany('nobody'),
    };
  });

  beforeEach(async () => {
    await seed(prisma, { now: new Date('2026-12-24T10:00:00Z') });
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const get = (path: string, slug: Slug = 'fixwell') =>
    http().get(path).set(headers[slug]);
  const post = (body: object, slug: Slug = 'fixwell') =>
    http().post('/technicians').set(headers[slug]).send(body);
  const patch = (id: string, body: object, slug: Slug = 'fixwell') =>
    http().patch(`/technicians/${id}`).set(headers[slug]).send(body);
  const list = async (query = '') => {
    const res = await get(`/technicians${query}`);
    expect(res.status).toBe(200);
    return res.body as Listed;
  };

  const ownId = TECHNICIAN_IDS.fixwell.plumber;
  const foreignId = TECHNICIAN_IDS.harbourline.plumber;
  // AVAILABLE in the seed; `ownId` is ON_JOB.
  const availableId = TECHNICIAN_IDS.fixwell.applianceRepairer;
  const row = (id: string) =>
    prisma.technician.findUniqueOrThrow({ where: { id } });
  const setStatus = (jobId: string, status: string) =>
    http().post(`/jobs/${jobId}/status`).set(headers.fixwell).send({ status });

  describe('GET /technicians', () => {
    it('lists only the company’s technicians, by name', async () => {
      const body = await list();
      expect(body).toMatchObject({ total: 8, limit: 20, offset: 0 });
      expect(body.data.map((t) => t.name)).toEqual(names);
    });

    it('filters by status', async () => {
      const body = await list('?status=ON_JOB');
      const expected = fixwell.filter((t) => t.status === 'ON_JOB');
      expect(expected.length).toBeGreaterThan(0);
      expect(body.total).toBe(expected.length);
      expect(body.data.every((t) => t.status === 'ON_JOB')).toBe(true);
    });

    it('filters by trade', async () => {
      const body = await list('?trade=PLUMBING');
      const expected = fixwell.filter((t) => t.trades.includes('PLUMBING'));
      expect(expected.length).toBeGreaterThan(0);
      expect(body.total).toBe(expected.length);
      expect(body.data.every((t) => t.trades.includes('PLUMBING'))).toBe(true);
    });

    it('pages, reporting the unpaged total', async () => {
      const body = await list('?limit=2&offset=2');
      expect(body).toMatchObject({ total: 8, limit: 2, offset: 2 });
      expect(body.data.map((t) => t.name)).toEqual(names.slice(2, 4));
    });

    it.each([
      'limit=0',
      'limit=1000',
      'offset=-1',
      'status=NOPE',
      'trade=NOPE',
      'foo=bar',
      'companyId=0193f000-0000-7000-8000-000000000002',
      'constructor=1',
      '__proto__=1',
      'valueOf=1',
    ])('rejects ?%s', async (query) => {
      const res = await get(`/technicians?${query}`);
      expect(res.status).toBe(400);
    });
  });

  describe('GET /technicians/:id', () => {
    it('returns the technician without the company id', async () => {
      const res = await get(`/technicians/${ownId}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: ownId,
        name: 'Tessa Marlowe',
        email: 'tessa.marlowe@example.com',
        phone: '555-0101',
        trades: ['PLUMBING'],
        status: 'ON_JOB',
        position: { lat: 38.251, lng: -122.642, at: expect.any(String) },
        base: { lat: 38.235, lng: -122.634 },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it('rejects an id that is not a UUID', async () => {
      await get('/technicians/1').expect(400);
    });

    it('hides another company’s technician', async () => {
      const res = await get(`/technicians/${foreignId}`);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        statusCode: 404,
        message: 'Not found',
        error: 'Not Found',
      });
    });
  });

  describe('POST /technicians', () => {
    it('creates a technician in the caller’s company', async () => {
      const res = await post(newTechnician);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Maria Holt',
        status: 'AVAILABLE',
        position: null,
        base: { lat: 38.24, lng: -122.64 },
      });
      expect(res.body).not.toHaveProperty('companyId');
      const body = await list();
      expect(body.total).toBe(9);
      expect(body.data.map((t) => t.name)).toContain('Maria Holt');
    });

    it.each([
      { ...newTechnician, companyId: FIXWELL_ID },
      { ...newTechnician, status: 'ON_JOB' },
      [newTechnician],
      [],
      {},
    ])('rejects %j', async (body) => {
      await post(body).expect(400);
      expect((await list()).total).toBe(8);
    });

    const json = JSON.stringify(newTechnician).slice(1, -1);
    const raw = (body: string) =>
      http()
        .post('/technicians')
        .set(headers.fixwell)
        .set('Content-Type', 'application/json')
        .send(body);

    it.each([
      `{${json},"constructor":1}`,
      `{${json},"__proto__":{"status":"ON_JOB"}}`,
      `{${json},"name":{"constructor":"x"}}`,
      `{${json},"toString":1}`,
      `{${json},"hasOwnProperty":1}`,
      `{${json},"prototype":{}}`,
    ])('rejects a reserved member: %s', async (body) => {
      await raw(body).expect(400);
      expect((await list()).total).toBe(8);
    });

    it('refuses very deep nesting without failing', async () => {
      const deep = `${'['.repeat(40000)}${']'.repeat(40000)}`;
      await raw(`{${json},"extra":${deep}}`).expect(400);
    });

    it.each([
      { email: 'a\ud800@example.com' },
      { name: 'a\ud800' },
      { name: '   ' },
      { name: 'Maria\nHolt' },
    ])('rejects the text %j', async (changes) => {
      await post({ ...newTechnician, ...changes }).expect(400);
      expect((await list()).total).toBe(8);
    });

    it('stores a name without the spaces around it', async () => {
      const res = await post({ ...newTechnician, name: '  Maria Holt ' });
      expect(res.body).toMatchObject({ name: 'Maria Holt' });
    });

    it('rejects a request with no body', async () => {
      await http().post('/technicians').set(headers.fixwell).expect(400);
    });

    it('allows an email once per company', async () => {
      await post(newTechnician).expect(201);
      const again = await post(newTechnician);
      expect(again.status).toBe(409);
      expect(again.body).toEqual({
        statusCode: 409,
        message: 'Already exists',
        error: 'Conflict',
      });
      await post(newTechnician, 'harbourline').expect(201);
    });
  });

  describe('PATCH /technicians/:id', () => {
    it('changes only the given fields', async () => {
      const before = (await get(`/technicians/${availableId}`)).body as object;
      const res = await patch(availableId, {
        status: 'OFF_DUTY',
        baseLat: 38.3,
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        ...before,
        status: 'OFF_DUTY',
        base: { lat: 38.3, lng: -122.655 },
        updatedAt: expect.any(String),
      });
    });

    it('asks for a field, and says only that', async () => {
      const res = await patch(ownId, {});
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        statusCode: 400,
        message:
          'Send at least one of: name, phone, trades, status, baseLat, baseLng',
        error: 'Bad Request',
      });
    });

    it.each([
      [],
      { name: '  ' },
      { name: null },
      { email: 'new@example.com' },
      { companyId: FIXWELL_ID },
      { status: 'EN_ROUTE' },
      { status: 'ON_JOB' },
    ])('rejects %j', async (body) => {
      await patch(ownId, body).expect(400);
    });

    it('rejects an id that is not a UUID', async () => {
      await patch('1', { name: 'Maria Holt' }).expect(400);
    });

    it('switches between available and off duty', async () => {
      for (const status of ['OFF_DUTY', 'OFF_DUTY', 'AVAILABLE']) {
        const res = await patch(availableId, { status });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ status });
      }
    });

    it.each([
      ['on a job', ownId],
      ['on the way', TECHNICIAN_IDS.fixwell.electrician],
    ])('keeps the status of a technician %s', async (_label, id) => {
      const before = await row(id);
      for (const status of ['AVAILABLE', 'OFF_DUTY']) {
        const res = await patch(id, { status, name: 'Not Applied' });
        expect(res.status).toBe(409);
        expect(res.body).toEqual({
          statusCode: 409,
          message: 'Technician is on a job',
          error: 'Conflict',
        });
      }
      await expect(row(id)).resolves.toEqual(before);
    });

    it('still changes the other fields of a busy technician', async () => {
      const res = await patch(ownId, { name: 'Tessa Marlowe-Reed' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: 'Tessa Marlowe-Reed',
        status: 'ON_JOB',
      });
    });

    it('cannot free a technician to start a second job', async () => {
      // FW-1002 is IN_PROGRESS and FW-1003 ASSIGNED, both theirs.
      await patch(ownId, { status: 'AVAILABLE' }).expect(409);
      await setStatus(JOB_IDS.fixwell.assigned, 'EN_ROUTE').expect(409);
      await setStatus(JOB_IDS.fixwell.inProgress, 'COMPLETED').expect(200);
      await expect(row(ownId)).resolves.toMatchObject({ status: 'AVAILABLE' });
    });

    it.each([{ name: 'Taken Over' }, { status: 'OFF_DUTY' }])(
      'cannot touch another company’s technician: %j',
      async (body) => {
        const before = await row(foreignId);
        await patch(foreignId, body).expect(404);
        await expect(row(foreignId)).resolves.toEqual(before);
      },
    );
  });

  describe('without a company', () => {
    it.each([
      ['get', '/technicians'],
      ['get', `/technicians/${ownId}`],
      ['post', '/technicians'],
      ['patch', `/technicians/${ownId}`],
    ] as const)('%s %s is 401', async (method, path) => {
      await http()[method](path).expect(401);
    });

    it('is 401 for an unknown company', async () => {
      await get('/technicians', 'nobody').expect(401);
    });
  });
});
