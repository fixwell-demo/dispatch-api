import { jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { type Run, RunLog, type Skill, SKILLS } from '../src/runs/run-log.js';
import { Clock } from '../src/scheduling/clock.js';
import {
  JOB_IDS,
  JOBS,
  TECHNICIAN_IDS,
  TECHNICIANS,
} from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp, resetRateLimits } from './helpers/app.js';
import { connectSocket, nextEvent } from './helpers/socket.js';
import { signToken } from './helpers/tokens.js';

const NOW = new Date('2026-12-24T10:00:00Z');
const AFTER = '2026-12-25T00:00:00Z';
const START = '2026-12-25T10:00:00.000Z';
const HUB = 'https://fixwelldemo.com';

interface ItemSchema {
  required: string[];
  properties: Record<
    string,
    { type: string; pattern?: string; maxLength?: number; enum?: string[] }
  >;
}

const schema = JSON.parse(
  readFileSync(
    new URL('../contracts/runs.schema.json', import.meta.url),
    'utf8',
  ),
) as { properties: { runs: { maxItems: number; items: ItemSchema } } };

/** By hand: there is no validator among the dependencies. */
function expectContract(runs: Run[]): void {
  const { maxItems, items } = schema.properties.runs;
  expect(runs.length).toBeLessThanOrEqual(maxItems);
  for (const run of runs) {
    expect(Object.keys(run).toSorted()).toEqual(items.required.toSorted());
    for (const [key, value] of Object.entries(run)) {
      const rule = items.properties[key];
      if (rule?.type === 'integer') {
        expect(Number.isInteger(value) && Number(value) >= 0).toBe(true);
        continue;
      }
      expect(typeof value).toBe(rule?.type);
      if (rule?.pattern) expect(value).toMatch(new RegExp(rule.pattern));
      if (rule?.maxLength) {
        expect(String(value).length).toBeLessThanOrEqual(rule.maxLength);
      }
      if (rule?.enum) expect(rule.enum).toContain(value);
    }
  }
}

describe('demo runs', () => {
  const previousCors = process.env['CORS_ORIGINS'];
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let headers: Record<string, string>;
  const open: Socket[] = [];

  beforeAll(async () => {
    process.env['CORS_ORIGINS'] = HUB;
    jest.spyOn(Clock.prototype, 'now').mockReturnValue(NOW);
    ({ app, prisma } = await createTestApp());
    headers = await asCompany('fixwell');
  });

  beforeEach(async () => {
    resetRateLimits(app);
    await seed(prisma, { now: NOW });
  });

  afterEach(() => {
    for (const socket of open.splice(0)) socket.disconnect();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
    process.env['CORS_ORIGINS'] = previousCors;
  });

  const http = () => request(app.getHttpServer());

  const runsOf = async (skill: Skill): Promise<Run[]> => {
    const res = await http().get(`/demo/runs?skill=${skill}`).expect(200);
    const body = res.body as { skill: string; runs: Run[] };
    expect(body.skill).toBe(skill);
    expectContract(body.runs);
    return body.runs;
  };
  const newest = async (skill: Skill) => (await runsOf(skill))[0];
  const everything = async () => {
    const all = await Promise.all(SKILLS.map(runsOf));
    return JSON.stringify(all);
  };

  it('is public and not stored', async () => {
    const res = await http()
      .get('/demo/runs?skill=nestjs-rest-api')
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it.each([
    '',
    '?skill=nope',
    '?skill=nestjs-rest-api&skill=prisma-postgres',
    '?skill=nestjs-rest-api&extra=1',
  ])('refuses "%s"', async (query) => {
    await http().get(`/demo/runs${query}`).expect(400);
  });

  it('allows the hub’s origin and no other', async () => {
    const path = '/demo/runs?skill=nestjs-rest-api';
    const allowed = await http().get(path).set('origin', HUB);
    expect(allowed.headers['access-control-allow-origin']).toBe(HUB);
    const other = await http().get(path).set('origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('records the applied migrations at start-up', async () => {
    for (let i = 0; i < 100; i++) {
      if ((await runsOf('prisma-postgres')).length > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await runsOf('prisma-postgres')).toEqual([
      expect.objectContaining({
        input: 'migrations',
        output: expect.stringMatching(/^\d+ applied, last \d{14}_\w+$/),
        result: 'ok',
      }),
    ]);
  });

  it('records REST requests, by keys and counts', async () => {
    await http()
      .get('/jobs?status=ASSIGNED&limit=2&offset=1')
      .set(headers)
      .expect(200);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'GET /jobs status=ASSIGNED limit=2 offset',
      output: expect.stringMatching(/^200 2 of \d+$/),
      result: 'ok',
    });

    await http().get(`/jobs/${JOB_IDS.fixwell.assigned}`).set(headers);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'GET /jobs/:id',
      output: '200 FW-1003 ASSIGNED',
    });

    await http()
      .get(`/technicians/${TECHNICIAN_IDS.fixwell.plumberAppliance}`)
      .set(headers);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'GET /technicians/:id',
      output: '200 technician AVAILABLE',
    });
  });

  const readOnly = () => asCompany('fixwell', { scopes: ['dispatch:read'] });

  it('records no 4xx of a read-only token', async () => {
    await http().get('/jobs?limit=1').set(headers).expect(200);
    const before = await runsOf('nestjs-rest-api');
    const visitor = await readOnly();
    for (let i = 0; i < 50; i++) {
      await http().get('/jobs?limit=spam').set(visitor).expect(400);
    }
    await http().get(`/jobs/${randomUUID()}`).set(visitor).expect(404);
    expect(await runsOf('nestjs-rest-api')).toEqual(before);
    await http().get('/jobs?limit=2').set(visitor).expect(200);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'GET /jobs limit=2',
    });
  });

  it('keeps one line for ten identical requests, the newest', async () => {
    await http().get('/technicians?limit=3').set(headers).expect(200);
    const length = (await runsOf('nestjs-rest-api')).length;
    const since = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 5));
    for (let i = 0; i < 10; i++) {
      await http().get('/technicians?limit=3').set(headers).expect(200);
    }
    const after = await runsOf('nestjs-rest-api');
    expect(after).toHaveLength(length);
    expect(after[0]!.at > since).toBe(true);
  });

  it.each([
    { limit: { toString: 1 }, status: { toString: 1 } },
    { limit: ['1'], status: null },
  ])('records a request whose body holds %j', async (body) => {
    await http().get('/jobs?offset=7').set(headers).send(body).expect(200);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'GET /jobs offset +2 other',
    });
  });

  it('records errors by status, not by message', async () => {
    await http()
      .post('/jobs')
      .set(headers)
      .send({ customerName: 'Orla Penhallow', 'Orla Penhallow': 1 })
      .expect(400);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'POST /jobs customerName +1 other',
      output: '400 Bad Request',
      result: 'error',
    });

    // Mapped from a database error after the interceptor has seen it.
    const job = JOBS.find((j) => j.reference === 'FW-1014');
    await http()
      .post('/jobs')
      .set(headers)
      .send({
        reference: 'FW-1014',
        title: 'Again',
        trade: job?.trade,
        customerName: job?.customerName,
        address: job?.address,
        lat: job?.lat,
        lng: job?.lng,
        durationMinutes: 45,
      })
      .expect(409);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      output: '409 Conflict',
      result: 'error',
    });
  });

  it('takes no text of the caller’s into the log', async () => {
    await http()
      .get('/jobs?buy-my-pills=1&status=spam&trade=spam&limit=spam')
      .set(headers)
      .expect(400);
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'GET /jobs status trade limit +1 other',
    });
    expect(await everything()).not.toMatch(/pills|spam/);
  });

  it('records nothing for anonymous or refused requests', async () => {
    const before = await everything();
    await http().get('/jobs?status=ASSIGNED').expect(401);
    await http().get(`/jobs/${JOB_IDS.fixwell.unassigned}/slots`).expect(401);
    await http()
      .get('/technicians')
      .set({ authorization: 'Bearer nonsense' })
      .expect(401);
    await http()
      .post('/jobs')
      .set(await asCompany('fixwell', { scopes: ['dispatch:read'] }))
      .send({})
      .expect(403);
    await expect(connectSocket(app)).rejects.toThrow('Unauthorized');
    expect(await everything()).toBe(before);
  });

  it('records slot requests and bookings', async () => {
    const id = JOB_IDS.fixwell.unassigned;
    await http()
      .get(`/jobs/${id}/slots?after=${AFTER}&limit=10`)
      .set(headers)
      .expect(200);
    const proposed = await newest('drive-time-scheduling');
    expect(proposed).toMatchObject({
      input: 'slots for FW-1014 (PLUMBING, 45 min)',
      result: 'ok',
    });
    const proposal = String.raw`\d\d:\d\d UTC \(\d+ min drive\)`;
    // Two plumbers are on duty.
    expect(proposed?.output).toMatch(
      new RegExp(`^2 proposals: ${proposal}, ${proposal}, estimated$`),
    );
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'GET /jobs/:id/slots after limit=10',
      output: '200 FW-1014 2 slots',
    });

    const book = () =>
      http().post(`/jobs/${id}/schedule`).set(headers).send({
        technicianId: TECHNICIAN_IDS.fixwell.plumberAppliance,
        start: START,
      });
    await book().expect(200);
    expect(await newest('drive-time-scheduling')).toMatchObject({
      input: 'book FW-1014 10:00 UTC',
      output: 'booked',
      result: 'ok',
    });
    await book().expect(409);
    expect(await newest('drive-time-scheduling')).toMatchObject({
      input: 'book FW-1014 10:00 UTC',
      output: 'The slot is no longer free',
      result: 'error',
    });
  });

  it('records a connection and a status change', async () => {
    const socket = await connectSocket(app, {
      token: await signToken({ company: 'fixwell' }),
    });
    open.push(socket);
    await nextEvent(socket, 'tracking.snapshot');
    expect(await newest('socketio-realtime')).toMatchObject({
      input: 'connect company=fixwell',
      output: expect.stringMatching(/^snapshot: 8 technicians, \d+ jobs$/),
      result: 'ok',
    });

    await http()
      .post(`/jobs/${JOB_IDS.fixwell.assigned}/status`)
      .set(headers)
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(await newest('socketio-realtime')).toMatchObject({
      input: 'job.status_changed FW-1003 CANCELLED',
      output: 'sent to 1 sockets',
    });
    expect(await newest('nestjs-rest-api')).toMatchObject({
      input: 'POST /jobs/:id/status status=CANCELLED',
    });
  });

  it('never holds a name, contact, address or token of the data', async () => {
    const id = JOB_IDS.fixwell.unassigned;
    await http().get('/technicians?limit=100').set(headers).expect(200);
    for (const technician of Object.values(TECHNICIAN_IDS.fixwell)) {
      await http().get(`/technicians/${technician}`).set(headers).expect(200);
    }
    await http().get(`/jobs/${id}`).set(headers).expect(200);
    await http().get(`/jobs/${id}/slots?limit=10`).set(headers).expect(200);
    await http()
      .post('/technicians')
      .set(headers)
      .send({
        name: 'Zebulon Quackenbush',
        email: 'zebulon@example.com',
        phone: '555-0199',
        trades: ['PLUMBING'],
        baseLat: 38.2,
        baseLng: -122.6,
      })
      .expect(201);
    const token = await signToken({ company: 'harbourline' });
    open.push(await connectSocket(app, { token }));
    await nextEvent(open[0] as Socket, 'tracking.snapshot');

    const all = await everything();
    const secrets = [
      ...TECHNICIANS.flatMap(({ name, email, phone }) => [
        ...name.split(' '),
        email,
        phone,
      ]),
      ...JOBS.flatMap(({ customerName, address }) => [customerName, address]),
      'Zebulon',
      'Quackenbush',
      '555-0199',
      token,
      headers['authorization'] ?? '',
      'eyJ',
    ];
    expect(secrets.filter((secret) => all.includes(secret))).toEqual([]);
    // Nor initials of a name.
    expect(all).not.toMatch(/\p{L}\*\*/u);
  });

  it('keeps 50 runs of 60', async () => {
    for (let i = 1; i <= 60; i++) {
      await http().get(`/jobs?limit=${i}`).set(headers).expect(200);
    }
    expect(await runsOf('nestjs-rest-api')).toHaveLength(50);
  });

  it('answers as usual when recording fails', async () => {
    const spy = jest
      .spyOn(RunLog.prototype, 'record')
      .mockImplementation(() => {
        throw new Error('broken');
      });
    await http().get('/jobs').set(headers).expect(200);
    await http()
      .get(`/jobs/${JOB_IDS.fixwell.unassigned}/slots`)
      .set(headers)
      .expect(200);
    spy.mockRestore();
  });
});
