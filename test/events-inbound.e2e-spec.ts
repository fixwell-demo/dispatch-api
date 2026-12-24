// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import { jest } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { EventBus } from '../src/events/event-bus.js';
import { sign } from '../src/events-api/signature.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { COMPANIES, JOB_IDS, TECHNICIAN_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { TrafficLimits } from '../src/tracking/traffic-limits.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { TechniciansService } from '../src/technicians/technicians.service.js';
import { asCompany, createTestApp, resetRateLimits } from './helpers/app.js';
import { connectSocket, nextEvent } from './helpers/socket.js';
import { signToken } from './helpers/tokens.js';

interface Event {
  id: string;
  type: string;
  version: number;
  occurred_at: string;
  source: string;
  data: {
    company: string;
    job: Record<string, unknown>;
    technician: { email: string };
  };
}

const fixture = readFileSync('test/fixtures/job-assigned.json', 'utf8');
/** The fixture with an id of its own. */
const event = (change: (event: Event) => void = () => {}): Event => {
  const copy = JSON.parse(fixture) as Event;
  copy.id = randomUUID();
  change(copy);
  return copy;
};

describe('POST /events/job-assigned', () => {
  const secret = randomBytes(32).toString('hex');
  const previous = {
    secret: process.env['INBOUND_HMAC_SECRET'],
    writes: process.env['RATE_LIMIT_WRITES_PER_MINUTE'],
  };
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const open: Socket[] = [];

  beforeAll(async () => {
    process.env['INBOUND_HMAC_SECRET'] = secret;
    // Far below the route's own limit, which must be the one that counts.
    process.env['RATE_LIMIT_WRITES_PER_MINUTE'] = '5';
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app?.close();
    process.env['INBOUND_HMAC_SECRET'] = previous.secret;
    process.env['RATE_LIMIT_WRITES_PER_MINUTE'] = previous.writes;
  });

  beforeEach(async () => {
    await seed(prisma);
    resetRateLimits(app);
    app.get(TrafficLimits).sessionAttempts.clear();
    app.get(TrafficLimits).joinAttempts.clear();
  });

  afterEach(() => {
    for (const socket of open.splice(0)) socket.disconnect();
    jest.restoreAllMocks();
  });

  const signed = (
    body: string,
    {
      key = secret,
      at = Math.floor(Date.now() / 1000),
      name = 'job.assigned',
    } = {},
  ): Record<string, string> => ({
    'content-type': 'application/json',
    'x-fixwell-event': name,
    'x-fixwell-delivery': randomUUID(),
    'x-fixwell-timestamp': String(at),
    'x-fixwell-signature': sign(key, String(at), Buffer.from(body)),
  });
  const unsigned = (): Record<string, string> => ({
    'content-type': 'application/json',
    'x-fixwell-event': 'job.assigned',
  });
  const post = (body: string, headers = signed(body)) =>
    request(app.getHttpServer())
      .post('/events/job-assigned')
      .set(headers)
      .send(body);
  const send = (value: unknown) => post(JSON.stringify(value));

  const jobs = () =>
    prisma.job.findMany({ orderBy: { id: 'asc' }, include: { company: true } });
  const findJob = (reference = 'FW-3001') =>
    prisma.job.findFirst({
      where: { reference },
      include: { technician: true },
    });

  /** Refused with this status, and no row added or changed. */
  const refused = async (
    status: number,
    act: () => request.Test,
  ): Promise<{ statusCode: number; message: unknown }> => {
    const before = await jobs();
    const res = await act().expect(status);
    expect(await jobs()).toEqual(before);
    return res.body as { statusCode: number; message: unknown };
  };

  it('creates the job and assigns it, and tells that company only', async () => {
    const connect = async (company: string) => {
      const socket = await connectSocket(app, {
        token: await signToken({ company }),
      });
      open.push(socket);
      await nextEvent(socket, 'tracking.snapshot');
      return socket;
    };
    const own = await connect('fixwell');
    const other = await connect('harbourline');

    // The fixture's own bytes, formatting included.
    const res = await post(fixture).expect(200);

    const job = await findJob();
    expect(res.body).toEqual({ status: 'applied', jobId: job?.id });
    expect(job).toMatchObject({
      companyId: COMPANIES[0]?.id,
      status: 'ASSIGNED',
      technicianId: TECHNICIAN_IDS.fixwell.plumberAppliance,
      title: 'Replace radiator valve',
      customerName: 'Petra Lindell',
    });
    await expect(nextEvent(own, 'job.status_changed')).resolves.toMatchObject({
      job: { reference: 'FW-3001', status: 'ASSIGNED' },
    });
    await expect(nextEvent(other, 'job.status_changed', 200)).rejects.toThrow();
  });

  it('answers a repeated id as a duplicate, and changes nothing', async () => {
    const value = event();
    const body = JSON.stringify(value);
    const headers = signed(body);
    const first = await post(body, headers).expect(200);
    const { jobId } = first.body as { jobId: string };
    const before = await jobs();
    for (const act of [
      () => post(body, headers),
      // Re-signed, as a retry would be, and with the id in another case.
      () => send({ ...value, id: value.id.toUpperCase() }),
    ]) {
      const res = await act().expect(200);
      expect(res.body).toEqual({ status: 'duplicate', jobId });
    }
    expect(await jobs()).toEqual(before);
  });

  it('evaluates a refused event again when it is sent again', async () => {
    const value = event(
      (e) => (e.data.technician.email = 'new.hire@example.com'),
    );
    await send(value).expect(422);
    await prisma.technician.update({
      where: { id: TECHNICIAN_IDS.fixwell.plumber },
      data: { email: 'new.hire@example.com' },
    });
    const res = await send(value).expect(200);
    expect(res.body).toMatchObject({ status: 'applied' });
  });

  /** Holds the next assignment until released. */
  const holdAssignment = () => {
    const service = app.get(JobsService);
    const real = service.applyAssignment.bind(service);
    let release: () => void = () => {};
    let started: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const running = new Promise<void>((resolve) => (started = resolve));
    const spy = jest
      .spyOn(service, 'applyAssignment')
      .mockImplementationOnce(async (...args) => {
        started();
        await held;
        return real(...args);
      });
    return { spy, running, release: () => release() };
  };

  it('answers 503 with Retry-After while the id is being processed', async () => {
    const value = event();
    const hold = holdAssignment();
    const first = send(value)
      .expect(200)
      .then((res) => res);
    await hold.running;
    const second = await send(value).expect(503);
    expect(second.headers['retry-after']).toBe('5');
    hold.release();
    expect((await first).body).toMatchObject({ status: 'applied' });
    const third = await send(value).expect(200);
    expect(third.body).toMatchObject({ status: 'duplicate' });
    expect(hold.spy).toHaveBeenCalledTimes(1);
  });

  it('has one effect for two deliveries at once', async () => {
    const value = event();
    const spy = jest.spyOn(app.get(JobsService), 'applyAssignment');
    const answers = await Promise.all([send(value), send(value)]);
    const outcomes = answers.map((res) =>
      res.status === 200
        ? (res.body as { status: string }).status
        : String(res.status),
    );
    expect(outcomes).toContain('applied');
    expect(['503', 'duplicate']).toContain(
      outcomes.find((outcome) => outcome !== 'applied'),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await prisma.job.count({ where: { reference: 'FW-3001' } })).toBe(1);
  });

  it('takes six events for one new reference at once', async () => {
    const answers = await Promise.all(
      Array.from({ length: 6 }, () =>
        send(event((e) => (e.data.job['reference'] = 'FW-3006'))),
      ),
    );
    expect(answers.map((res) => res.status)).toEqual(Array(6).fill(200));
    expect(await prisma.job.count({ where: { reference: 'FW-3006' } })).toBe(1);
  });

  it('creates one job for six assignments at once, without taking turns', async () => {
    const companyId = COMPANIES[0]?.id ?? '';
    const plan = { ...(event().data.job as object), reference: 'FW-3007' };
    const service = app.get(JobsService);
    const written = await Promise.all(
      Array.from({ length: 6 }, () =>
        service.applyAssignment(
          companyId,
          plan as Parameters<JobsService['applyAssignment']>[1],
          TECHNICIAN_IDS.fixwell.plumber,
        ),
      ),
    );
    expect(new Set(written.map((job) => job.id)).size).toBe(1);
  });

  it('leaves the plan alone when the job sets off between read and write', async () => {
    await send(event((e) => (e.data.job['reference'] = 'FW-3008'))).expect(200);
    const before = await findJob('FW-3008');
    let answer: Promise<request.Response> | undefined;
    await prisma.$transaction(async (tx) => {
      // Uncommitted: the request reads ASSIGNED and then waits for this row.
      await tx.job.update({
        where: { id: before?.id },
        data: { status: 'EN_ROUTE' },
      });
      answer = send(
        event((e) => {
          e.data.job['reference'] = 'FW-3008';
          e.data.job['title'] = 'Too late';
        }),
      ).then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect((await answer)?.status).toBe(409);
    expect(await findJob('FW-3008')).toMatchObject({
      title: before?.title,
      status: 'EN_ROUTE',
    });
  });

  it('answers 422 to a technician removed before the write', async () => {
    jest
      .spyOn(app.get(TechniciansService), 'findByEmail')
      .mockResolvedValueOnce({ id: randomUUID() } as never);
    await refused(422, () => send(event()));
  });

  it('keeps the newer assignment when an older event arrives late', async () => {
    const at = (time: string, email: string) =>
      event((e) => {
        e.occurred_at = time;
        e.data.job['reference'] = 'FW-3009';
        e.data.technician.email = email;
      });
    const newer = await send(
      at('2026-12-24T09:00:00Z', 'tessa.marlowe@example.com'),
    ).expect(200);
    const { jobId } = newer.body as { jobId: string };
    const late = at('2026-12-24T08:00:00Z', 'jonah.penrose@example.com');
    for (const status of ['superseded', 'duplicate']) {
      const res = await send(late).expect(200);
      expect(res.body).toEqual({ status, jobId });
    }
    expect((await findJob('FW-3009'))?.technicianId).toBe(
      TECHNICIAN_IDS.fixwell.plumber,
    );
    // As new as the last one applied, and newer: both apply.
    for (const time of ['2026-12-24T11:00:00+02:00', '2026-12-24T09:30:00Z']) {
      const res = await send(at(time, 'jonah.penrose@example.com')).expect(200);
      expect(res.body).toEqual({ status: 'applied', jobId });
    }
    expect((await findJob('FW-3009'))?.technicianId).toBe(
      TECHNICIAN_IDS.fixwell.plumberAppliance,
    );
  });

  const dated = (reference: string, time: string) =>
    event((e) => {
      e.occurred_at = time;
      e.data.job['reference'] = reference;
    });

  it('refuses a time over 300 seconds ahead, and remembers nothing', async () => {
    const ahead = (seconds: number) =>
      new Date(Date.now() + seconds * 1000).toISOString();
    const future = dated('FW-3010', ahead(3600));
    const answer = await refused(400, () => send(future));
    expect(answer.message).toContain('occurred_at');
    expect(JSON.stringify(answer)).not.toContain(future.occurred_at);
    const res = await send(dated('FW-3010', '2026-12-24T09:00:00Z'));
    expect(res.body).toMatchObject({ status: 'applied' });
    // The same id was not kept, and a clock a little fast is let through.
    future.occurred_at = ahead(240);
    const retried = await send(future).expect(200);
    expect(retried.body).toMatchObject({ status: 'applied' });
  });

  it.each<[string, string, () => Promise<unknown>]>([
    [
      'the simulator reseeds',
      // Of the fixtures, so there again after the reseed.
      'FW-1014',
      async () => {
        await seed(prisma);
        app.get(EventBus).publish({
          type: 'tracking.reset',
          companyId: COMPANIES[0]?.id ?? '',
          at: new Date().toISOString(),
        });
      },
    ],
    // As the nightly reset does, from a process of its own.
    ['the job is gone', 'FW-3011', () => seed(prisma)],
  ])('applies an older event after %s', async (_label, reference, reset) => {
    await send(dated(reference, '2026-12-24T09:00:00Z')).expect(200);
    await reset();
    const res = await send(dated(reference, '2026-12-24T08:00:00Z'));
    const job = await findJob(reference);
    expect(res.body).toEqual({ status: 'applied', jobId: job?.id });
    expect(job?.technicianId).toBe(TECHNICIAN_IDS.fixwell.plumberAppliance);
  });

  it('keeps the customer name of a job it knows', async () => {
    await send(event()).expect(200);
    await send(
      event((e) => (e.data.job['customerName'] = 'Another Name')),
    ).expect(200);
    expect((await findJob())?.customerName).toBe('Petra Lindell');
  });

  it('updates the plan of a job it knows', async () => {
    await send(event()).expect(200);
    await send(
      event((e) => {
        e.data.job['title'] = 'Replace two valves';
        e.data.job['durationMinutes'] = 90;
        e.data.job['scheduledStart'] = '2026-12-24T14:00:00Z';
      }),
    ).expect(200);
    expect(await findJob()).toMatchObject({
      title: 'Replace two valves',
      durationMinutes: 90,
      scheduledStart: new Date('2026-12-24T14:00:00Z'),
      status: 'ASSIGNED',
    });
    expect(await prisma.job.count({ where: { reference: 'FW-3001' } })).toBe(1);
  });

  it('reassigns to another technician', async () => {
    await send(event()).expect(200);
    await send(
      event((e) => (e.data.technician.email = 'tessa.marlowe@example.com')),
    ).expect(200);
    expect((await findJob())?.technicianId).toBe(
      TECHNICIAN_IDS.fixwell.plumber,
    );
  });

  describe('refuses with 401, and changes nothing', () => {
    const body = () => JSON.stringify(event());
    const old = () => Math.floor(Date.now() / 1000) - 301;
    const ahead = () => Math.floor(Date.now() / 1000) + 302;

    it.each([
      [
        'a wrong secret',
        (b: string) => post(b, signed(b, { key: 'x'.repeat(64) })),
      ],
      [
        'no signature headers',
        (b: string) =>
          post(b, {
            'content-type': 'application/json',
            'x-fixwell-event': 'job.assigned',
          }),
      ],
      ['a stale timestamp', (b: string) => post(b, signed(b, { at: old() }))],
      [
        'a timestamp from the future',
        (b: string) => post(b, signed(b, { at: ahead() })),
      ],
      [
        'a body changed by one byte',
        (b: string) => post(b.replace('FW-3001', 'FW-3002'), signed(b)),
      ],
      ['a space added to the body', (b: string) => post(`${b} `, signed(b))],
      [
        'no body',
        () =>
          request(app.getHttpServer())
            .post('/events/job-assigned')
            .set(signed('{}')),
      ],
      ['a body that is not valid', () => post('{"nothing":1}', signed('{}'))],
      ['unsigned broken JSON', () => post('{"oops', unsigned())],
      [
        'an unsigned body of 120 kB',
        () => post(`{"a":"${'x'.repeat(120_000)}"}`, unsigned()),
      ],
      ['a signed body over 64 kB', () => post(`{"a":"${'x'.repeat(66_000)}"}`)],
      [
        'an unknown charset',
        (b: string) =>
          post(b, {
            'content-type': 'application/json; charset=klingon',
          }),
      ],
      [
        'an unsigned compressed body',
        () =>
          request(app.getHttpServer())
            .post('/events/job-assigned')
            .set({ ...unsigned(), 'content-encoding': 'gzip' })
            .send('not gzip at all'),
      ],
      [
        'a compressed body, signed before compressing',
        (b: string) => {
          const test = request(app.getHttpServer())
            .post('/events/job-assigned')
            .set({ ...signed(b), 'content-encoding': 'gzip' });
          test.write(gzipSync(b));
          return test;
        },
      ],
    ])('%s', async (_label, act) => {
      const before = await jobs();
      const res = await act(body()).expect(401);
      expect(await jobs()).toEqual(before);
      // The same bytes as for a wrong signature.
      expect(res.text).toBe('{"message":"Unauthorized","statusCode":401}');
      expect(res.headers['content-type']).toMatch(/^application\/json/);
    });

    it('does not remember the id of a refused event', async () => {
      const value = JSON.stringify(event());
      await post(value, signed(value, { key: 'x'.repeat(64) })).expect(401);
      await post(value).expect(200);
    });
  });

  it.each<[string, (e: Event) => void]>([
    ['an unknown property', (e) => Object.assign(e, { extra: 1 })],
    [
      'an unknown property of the data',
      (e) => Object.assign(e.data, { extra: 1 }),
    ],
    [
      'an unknown property of the job',
      (e) => (e.data.job['status'] = 'COMPLETED'),
    ],
    ['a reserved property', (e) => (e.data.job['constructor'] = 'x')],
    ['another type', (e) => (e.type = 'job.cancelled')],
    ['another source', (e) => (e.source = 'website')],
    ['another version', (e) => (e.version = 2)],
    ['an id that is no UUID', (e) => (e.id = '1')],
    ['no time', (e) => (e.occurred_at = 'today')],
    ['no data', (e) => Object.assign(e, { data: undefined })],
    ['no job', (e) => Object.assign(e.data, { job: undefined })],
    ['a list of jobs', (e) => Object.assign(e.data, { job: [e.data.job] })],
    ['no technician', (e) => Object.assign(e.data, { technician: null })],
    ['a broken e-mail', (e) => (e.data.technician.email = 'jonah')],
    ['a bad reference', (e) => (e.data.job['reference'] = 'x')],
    ['a null start', (e) => (e.data.job['scheduledStart'] = null)],
  ])('answers 400 to %s', async (_label, change) => {
    await refused(400, () => send(event(change)));
  });

  it('answers 400 to an event name that is not the type', async () => {
    const body = JSON.stringify(event());
    await refused(400, () => post(body, signed(body, { name: 'job.other' })));
  });

  it('answers 400 to input nested too deeply', async () => {
    const deep = `{"a":${'['.repeat(20)}${']'.repeat(20)}}`;
    await refused(400, () => post(deep));
  });

  it.each(['{"oops": zebra', '', '"zebra"', '[]', 'null'])(
    'answers 400 to the signed body %j, without quoting it',
    async (body) => {
      const answer = await refused(400, () => post(body));
      expect(answer.message).toBe('The body must be a JSON object');
      expect(JSON.stringify(answer)).not.toContain('zebra');
    },
  );

  it('does not remember the id of an invalid event', async () => {
    const value = event((e) => (e.data.job['title'] = ''));
    await send(value).expect(400);
    value.data.job['title'] = 'Fixed';
    await send(value).expect(200);
  });

  it.each<[string, (e: Event) => void]>([
    ['company', (e) => (e.data.company = 'nobody')],
    ['technician', (e) => (e.data.technician.email = 'no.one@example.com')],
    [
      'e-mail in another case',
      (e) => (e.data.technician.email = 'Jonah.Penrose@example.com'),
    ],
    // Casper works for Harbourline.
    [
      'technician of this company',
      (e) => (e.data.technician.email = 'casper.nyland@example.com'),
    ],
  ])('answers 422 to an unknown %s', async (_label, change) => {
    const before = await prisma.technician.count();
    await refused(422, () => send(event(change)));
    expect(await prisma.technician.count()).toBe(before);
  });

  it('keeps to the named company when references collide', async () => {
    const theirs = await findJob('HL-2005');
    await send(
      event((e) => {
        e.data.job['reference'] = 'HL-2005';
      }),
    ).expect(200);
    expect(
      await prisma.job.findUnique({
        where: { id: JOB_IDS.harbourline.unassigned },
      }),
    ).toMatchObject({ title: theirs?.title, status: 'UNASSIGNED' });
  });

  it.each<[string, (e: Event) => void]>([
    [
      'a new job for a technician without the trade',
      (e) => (e.data.technician.email = 'rowan.quill@example.com'),
    ],
    [
      'a known job for a technician without the trade',
      (e) => {
        e.data.job['reference'] = 'FW-1014';
        e.data.technician.email = 'rowan.quill@example.com';
      },
    ],
    ['a completed job', (e) => (e.data.job['reference'] = 'FW-1001')],
    ['a job under way', (e) => (e.data.job['reference'] = 'FW-1002')],
    // FW-1006 is electrical.
    ['a job of another trade', (e) => (e.data.job['reference'] = 'FW-1006')],
  ])('answers 409 to %s', async (_label, change) => {
    await refused(409, () => send(event(change)));
  });

  it('lets a retry through after a failure of its own', async () => {
    const value = event();
    jest
      .spyOn(app.get(JobsService), 'applyAssignment')
      .mockRejectedValueOnce(new Error('database away'));
    await send(value).expect(500);
    await send(value).expect(200);
    expect((await findJob())?.status).toBe('ASSIGNED');
  });

  it('allows 60 a minute per address, unsigned ones counted', async () => {
    const value = event((e) => (e.data.company = 'nobody'));
    for (let i = 0; i < 60; i++) {
      await post('{"oops', unsigned()).expect(401);
    }
    const res = await send(value).expect(429);
    expect(res.body).toEqual({ statusCode: 429, message: 'Too Many Requests' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(res.headers).not.toHaveProperty('retry-after-events');
    await request(app.getHttpServer())
      .get('/jobs')
      .set(await asCompany('fixwell'))
      .expect(200);
  });

  it('records no run of its own', async () => {
    await send(event()).expect(200);
    const res = await request(app.getHttpServer())
      .get('/demo/runs?skill=nestjs-rest-api')
      .expect(200);
    expect(JSON.stringify(res.body)).not.toContain('/events');
  });

  it('is documented without the token', async () => {
    const res = await request(app.getHttpServer()).get('/docs-json');
    const operation = (
      res.body as {
        paths: Record<
          string,
          {
            post: {
              security?: object[];
              parameters: { name: string; in: string }[];
              requestBody: object;
              responses: Record<string, unknown>;
            };
          }
        >;
      }
    ).paths['/events/job-assigned']?.post;
    expect(operation?.security).toBeUndefined();
    expect(
      operation?.parameters.map((p) => p.name.toLowerCase()).toSorted(),
    ).toEqual([
      'x-fixwell-delivery',
      'x-fixwell-event',
      'x-fixwell-signature',
      'x-fixwell-timestamp',
    ]);
    expect(JSON.stringify(operation?.requestBody)).toContain(
      'JobAssignedEventDto',
    );
    expect(Object.keys(operation?.responses ?? {})).toEqual([
      '200',
      '400',
      '401',
      '404',
      '409',
      '422',
      '429',
      '503',
    ]);
  });
});
