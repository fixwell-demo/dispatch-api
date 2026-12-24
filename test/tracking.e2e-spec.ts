// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import { jest } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { EventBus } from '../src/events/event-bus.js';
import type { JobDto } from '../src/jobs/dto/job.dto.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { JOB_IDS, TECHNICIAN_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import type { TechnicianDto } from '../src/technicians/dto/technician.dto.js';
import { TrackingSnapshot } from '../src/tracking/tracking-snapshot.js';
import { TrafficLimits } from '../src/tracking/traffic-limits.js';
import { asCompany, createTestApp } from './helpers/app.js';
import {
  baseUrl,
  connectSocket,
  type ConnectOptions,
  nextEvent,
} from './helpers/socket.js';
import { forgedTokens, signToken } from './helpers/tokens.js';

interface Snapshot {
  technicians: TechnicianDto[];
  jobs: JobDto[];
  at: string;
}

const APP_ORIGIN = 'https://app.fixwelldemo.com';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('tracking socket', () => {
  const previous = {
    cors: process.env['CORS_ORIGINS'],
    demo: process.env['DEMO_TOKENS_ENABLED'],
  };
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const open: Socket[] = [];

  beforeAll(async () => {
    process.env['CORS_ORIGINS'] = APP_ORIGIN;
    process.env['DEMO_TOKENS_ENABLED'] = 'true';
    ({ app, prisma } = await createTestApp());
    await baseUrl(app);
  });

  afterAll(async () => {
    await app?.close();
    process.env['CORS_ORIGINS'] = previous.cors;
    process.env['DEMO_TOKENS_ENABLED'] = previous.demo;
  });

  beforeEach(async () => {
    await seed(prisma);
    // The tests share the app, and together connect faster than one client may.
    const limits = app.get(TrafficLimits);
    limits.sessionAttempts.clear();
    limits.joinAttempts.clear();
  });

  afterEach(async () => {
    for (const socket of open.splice(0)) socket.disconnect();
    jest.restoreAllMocks();
    // So the server has counted them out before the next test.
    await pause(50);
  });

  const http = () => request(app.getHttpServer());
  const tokenFor = (company: string) => signToken({ company });

  const connect = async (options: ConnectOptions) => {
    const socket = await connectSocket(app, options);
    open.push(socket);
    return socket;
  };

  const connectAs = async (company: string) => {
    const socket = await connect({ token: await tokenFor(company) });
    const snapshot = await nextEvent<Snapshot>(socket, 'tracking.snapshot');
    return { socket, snapshot };
  };

  const refusal = (options: ConnectOptions) =>
    connect(options).then(
      () => 'connected',
      (error: Error) => error.message,
    );

  const assign = async (company: 'fixwell' | 'harbourline') => {
    const technician =
      company === 'fixwell'
        ? TECHNICIAN_IDS.fixwell.plumberAppliance
        : TECHNICIAN_IDS.harbourline.cleanerAppliance;
    const id = JOB_IDS[company].unassigned;
    const res = await http()
      .post(`/jobs/${id}/assign`)
      .set(await asCompany(company))
      .send({ technicianId: technician })
      .expect(200);
    return { job: res.body as JobDto, technician };
  };

  describe('isolation between companies', () => {
    it('puts only the own, unfinished rows in the snapshot', async () => {
      for (const company of ['fixwell', 'harbourline'] as const) {
        const { snapshot } = await connectAs(company);
        const headers = await asCompany(company);
        const technicians = await http()
          .get('/technicians?limit=100')
          .set(headers);
        const jobs = await http().get('/jobs?limit=100').set(headers);
        expect(snapshot.technicians).toEqual(technicians.body.data);
        const unfinished = (jobs.body.data as JobDto[]).filter(
          (job) => !['COMPLETED', 'CANCELLED'].includes(job.status),
        );
        expect(unfinished.length).toBeGreaterThan(0);
        expect(unfinished.length).toBeLessThan(jobs.body.data.length);
        expect(snapshot.jobs).toEqual(unfinished);
        expect(new Date(snapshot.at).toISOString()).toBe(snapshot.at);
      }
    });

    it('sends a job change to its own company only', async () => {
      const { socket: fixwell } = await connectAs('fixwell');
      const { socket: harbourline } = await connectAs('harbourline');
      const { job, technician } = await assign('harbourline');

      const event = await nextEvent(harbourline, 'job.status_changed');
      expect(event).toEqual({
        job: {
          id: job.id,
          reference: job.reference,
          status: 'ASSIGNED',
          technicianId: technician,
        },
        at: job.updatedAt,
      });
      await expect(
        nextEvent(fixwell, 'job.status_changed', 300),
      ).rejects.toThrow('No job.status_changed event');
    });

    it('sends every status change, and nothing for a refused one', async () => {
      const { socket } = await connectAs('fixwell');
      const { job } = await assign('fixwell');
      await nextEvent(socket, 'job.status_changed');
      const headers = await asCompany('fixwell');
      const status = (value: string) =>
        http()
          .post(`/jobs/${job.id}/status`)
          .set(headers)
          .send({ status: value });

      await status('EN_ROUTE').expect(200);
      await expect(
        nextEvent(socket, 'job.status_changed'),
      ).resolves.toMatchObject({ job: { status: 'EN_ROUTE' } });

      await status('COMPLETED').expect(409);
      await expect(
        nextEvent(socket, 'job.status_changed', 300),
      ).rejects.toThrow();
    });

    it('publishes nothing for a change that was rolled back', async () => {
      const { socket } = await connectAs('fixwell');
      const { job, technician } = await assign('fixwell');
      await nextEvent(socket, 'job.status_changed');
      await prisma.technician.update({
        where: { id: technician },
        data: { status: 'OFF_DUTY' },
      });
      // Refused after the job row was already written in the transaction.
      await http()
        .post(`/jobs/${job.id}/status`)
        .set(await asCompany('fixwell'))
        .send({ status: 'EN_ROUTE' })
        .expect(409);
      await expect(
        nextEvent(socket, 'job.status_changed', 300),
      ).rejects.toThrow();
    });
  });

  describe('technician status', () => {
    it('follows the job, in the own company only', async () => {
      const { socket: fixwell } = await connectAs('fixwell');
      const { socket: harbourline } = await connectAs('harbourline');
      const { job, technician } = await assign('fixwell');
      const headers = await asCompany('fixwell');
      for (const [status, expected] of [
        ['EN_ROUTE', 'EN_ROUTE'],
        ['IN_PROGRESS', 'ON_JOB'],
        ['COMPLETED', 'AVAILABLE'],
      ]) {
        const res = await http()
          .post(`/jobs/${job.id}/status`)
          .set(headers)
          .send({ status })
          .expect(200);
        await expect(
          nextEvent(fixwell, 'technician.status_changed'),
        ).resolves.toEqual({
          technician: { id: technician, status: expected },
          at: (res.body as JobDto).updatedAt,
        });
      }
      await expect(
        nextEvent(harbourline, 'technician.status_changed', 300),
      ).rejects.toThrow();
    });

    it('says nothing when the status stays as it was', async () => {
      const { socket } = await connectAs('fixwell');
      const { job, technician } = await assign('fixwell');
      const headers = await asCompany('fixwell');
      // Cancelling a job not yet started leaves the technician alone.
      await http()
        .post(`/jobs/${job.id}/status`)
        .set(headers)
        .send({ status: 'CANCELLED' })
        .expect(200);
      await http()
        .patch(`/technicians/${technician}`)
        .set(headers)
        .send({ status: 'AVAILABLE', name: 'Same Status' })
        .expect(200);
      await expect(
        nextEvent(socket, 'technician.status_changed', 300),
      ).rejects.toThrow();
    });

    it('says nothing for a refused change', async () => {
      const { socket } = await connectAs('fixwell');
      const { job, technician } = await assign('fixwell');
      await prisma.technician.update({
        where: { id: technician },
        data: { status: 'ON_JOB' },
      });
      const headers = await asCompany('fixwell');
      await http()
        .post(`/jobs/${job.id}/status`)
        .set(headers)
        .send({ status: 'EN_ROUTE' })
        .expect(409);
      await http()
        .patch(`/technicians/${technician}`)
        .set(headers)
        .send({ status: 'OFF_DUTY' })
        .expect(409);
      await expect(
        nextEvent(socket, 'technician.status_changed', 300),
      ).rejects.toThrow();
    });

    it('announces a status set by hand', async () => {
      const { socket } = await connectAs('fixwell');
      const technician = TECHNICIAN_IDS.fixwell.plumberAppliance;
      const res = await http()
        .patch(`/technicians/${technician}`)
        .set(await asCompany('fixwell'))
        .send({ status: 'OFF_DUTY' })
        .expect(200);
      await expect(
        nextEvent(socket, 'technician.status_changed'),
      ).resolves.toEqual({
        technician: { id: technician, status: 'OFF_DUTY' },
        at: (res.body as TechnicianDto).updatedAt,
      });
    });
  });

  it('delivers after the snapshot what happened while it was read', async () => {
    const snapshots = app.get(TrackingSnapshot);
    const read = snapshots.of.bind(snapshots);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let reading = () => {};
    const started = new Promise<void>((resolve) => (reading = resolve));
    jest.spyOn(snapshots, 'of').mockImplementationOnce(async (companyId) => {
      const result = await read(companyId);
      reading();
      await held;
      return result;
    });
    const company = await prisma.company.findUniqueOrThrow({
      where: { slug: 'fixwell' },
    });

    const socket = await connect({ token: await tokenFor('fixwell') });
    const received: string[] = [];
    socket.onAny((name: string) => received.push(name));
    await started;
    const events = app.get(EventBus);
    const at = new Date().toISOString();
    events.publish({ type: 'tracking.reset', companyId: company.id, at });
    events.publish({
      type: 'technician.status_changed',
      companyId: company.id,
      technician: {
        id: TECHNICIAN_IDS.fixwell.plumber,
        status: 'AVAILABLE',
      },
      at,
    });
    await pause(100);
    expect(received).toEqual([]);
    release();
    await pause(200);
    expect(received).toEqual([
      'tracking.snapshot',
      'tracking.reset',
      'technician.status_changed',
    ]);
  });

  describe('handshake', () => {
    it('refuses every unusable token with the same error', async () => {
      const cases: [string, ConnectOptions][] = [
        ['no token', {}],
        ['an empty token', { token: '' }],
        ['not a JWT', { token: 'nonsense' }],
        ['a number', { client: { auth: { token: 7 } } }],
        ['expired', { token: await signToken({}, { expiresIn: -10 }) }],
        ['no read scope', { token: await signToken({ scope: '' }) }],
        [
          'write scope only',
          { token: await signToken({ scope: 'dispatch:write' }) },
        ],
        ['unknown company', { token: await tokenFor('nobody') }],
        ['in the query', { client: { query: { token: await signToken() } } }],
        [
          'in a header',
          {
            client: {
              extraHeaders: { authorization: `Bearer ${await signToken()}` },
            },
          },
        ],
      ];
      for (const [label, token] of await forgedTokens()) {
        cases.push([label, { token }]);
      }
      for (const [label, options] of cases) {
        expect([label, await refusal(options)]).toEqual([
          label,
          'Unauthorized',
        ]);
      }
    });

    it('lets nobody into the default namespace', async () => {
      const token = await signToken();
      await expect(refusal({ namespace: '/', token })).resolves.toBe(
        'Unauthorized',
      );
    });

    it('takes a demo token', async () => {
      const res = await http()
        .post('/demo/token')
        .send({ company: 'fixwell' })
        .expect(201);
      const socket = await connect({ token: res.body.token as string });
      await expect(
        nextEvent(socket, 'tracking.snapshot'),
      ).resolves.toBeDefined();
    });
  });

  it('disconnects a socket when its token expires', async () => {
    const socket = await connect({
      token: await signToken({}, { expiresIn: 2 }),
    });
    await nextEvent(socket, 'tracking.snapshot');
    const reason = new Promise<string>((resolve) =>
      socket.once('disconnect', resolve),
    );
    // Not before its time.
    await pause(500);
    expect(socket.connected).toBe(true);
    await expect(reason).resolves.toBe('io server disconnect');
  }, 10_000);

  describe('abuse', () => {
    it('refuses the eleventh connection from one address', async () => {
      const token = await signToken();
      const sockets: Socket[] = [];
      for (let i = 0; i < 10; i++) sockets.push(await connect({ token }));
      await expect(refusal({ token })).resolves.toBe('Too many connections');
      sockets[0]?.disconnect();
      await pause(50);
      await expect(refusal({ token })).resolves.toBe('connected');
    });

    it('does not count refused or expired sockets', async () => {
      for (let i = 0; i < 8; i++) {
        await expect(refusal({ token: 'nonsense' })).resolves.toBe(
          'Unauthorized',
        );
      }
      const expiring = await signToken({}, { expiresIn: 1 });
      const sockets: Socket[] = [];
      for (let i = 0; i < 10; i++) {
        sockets.push(await connect({ token: expiring }));
      }
      await pause(2100);
      expect(sockets.filter((s) => s.connected)).toEqual([]);
      const token = await signToken();
      for (let i = 0; i < 10; i++) await connect({ token });
    }, 15_000);

    it('counts by the peer, whatever X-Forwarded-For says', async () => {
      const token = await signToken();
      const from = (n: number) => ({
        token,
        client: {
          extraHeaders: { 'x-forwarded-for': `203.0.113.${n}` },
        },
      });
      for (let i = 1; i <= 10; i++) await connect(from(i));
      await expect(refusal(from(11))).resolves.toBe('Too many connections');
    });

    it('cuts off a client that emits, which changes nothing', async () => {
      const harbourline = await prisma.company.findUniqueOrThrow({
        where: { slug: 'harbourline' },
      });
      const before = await prisma.job.findMany({ orderBy: { id: 'asc' } });
      let answered = false;
      const answer = () => {
        answered = true;
      };
      for (const [event, payload] of [
        ['join', `company:${harbourline.id}`],
        ['subscribe', { company: 'harbourline' }],
        [
          'job.status_changed',
          { job: { id: JOB_IDS.fixwell.unassigned, status: 'CANCELLED' } },
        ],
        ['bytes', Buffer.from('abc')],
      ] as const) {
        const { socket } = await connectAs('fixwell');
        const gone = new Promise((resolve) =>
          socket.once('disconnect', resolve),
        );
        socket.emit(event, payload, answer);
        await expect(gone).resolves.toBeDefined();
      }
      await pause(200);
      await expect(
        prisma.job.findMany({ orderBy: { id: 'asc' } }),
      ).resolves.toEqual(before);
      expect(answered).toBe(false);
      expect(app.get(TrafficLimits).sockets.count('127.0.0.1')).toBe(0);
    });

    it('disconnects a client that sends an over-long message', async () => {
      const { socket } = await connectAs('fixwell');
      const gone = new Promise((resolve) => socket.once('disconnect', resolve));
      socket.emit('noise', 'a'.repeat(20_000));
      await expect(gone).resolves.toBeDefined();
    });

    it.each([
      ['no Origin', undefined, 'connected'],
      ['a listed origin', APP_ORIGIN, 'connected'],
      ['a foreign origin', 'https://evil.example', 'websocket error'],
      ['an opaque origin', 'null', 'websocket error'],
    ])('answers a websocket with %s', async (_label, origin, expected) => {
      const token = await signToken();
      await expect(refusal({ token, origin })).resolves.toBe(expected);
    });

    it('takes the same origin', async () => {
      const token = await signToken();
      const origin = await baseUrl(app);
      await expect(refusal({ token, origin })).resolves.toBe('connected');
    });

    it('refuses a polling handshake from a foreign origin', async () => {
      const url = `${await baseUrl(app)}/socket.io/?EIO=4&transport=polling`;
      const foreign = await fetch(url, {
        headers: { origin: 'https://evil.example' },
      });
      expect(foreign.status).toBe(403);
      expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
      const listed = await fetch(url, { headers: { origin: APP_ORIGIN } });
      expect(listed.status).toBe(200);
      expect(listed.headers.get('access-control-allow-origin')).toBe(
        APP_ORIGIN,
      );
    });

    it('serves the client script', async () => {
      const res = await fetch(`${await baseUrl(app)}/socket.io/socket.io.js`);
      expect(res.status).toBe(200);
    });
  });
});
