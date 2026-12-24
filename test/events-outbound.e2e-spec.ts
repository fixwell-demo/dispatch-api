// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { changedBy } from '../src/events/change-origin.js';
import { OUTBOUND_OPTIONS } from '../src/events-api/outbound.dispatcher.js';
import { sign, verify } from '../src/events-api/signature.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { COMPANIES, JOB_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

interface Contract {
  required: string[];
  properties: {
    data: { required: string[]; properties: { job: { required: string[] } } };
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('outbound job.status_changed', () => {
  const secret = randomBytes(32).toString('hex');
  const inbound = randomBytes(32).toString('hex');
  const names = [
    'OPS_APP_WEBHOOK_URL',
    'OUTBOUND_HMAC_SECRET',
    'INBOUND_HMAC_SECRET',
  ];
  const previous = names.map((name) => process.env[name]);
  const received: Received[] = [];
  /** What the receiver does with the next requests; 204 once used up. */
  const answers: (number | 'hang')[] = [];
  let receiver: Server;
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push({
          path: req.url ?? '',
          headers: req.headers,
          body: Buffer.concat(chunks),
        });
        const answer = answers.shift() ?? 204;
        if (answer === 'hang') return;
        res.writeHead(answer, answer === 307 ? { location: '/elsewhere' } : {});
        res.end();
      });
    });
    await new Promise<void>((done) => receiver.listen(0, '127.0.0.1', done));
    const { port } = receiver.address() as AddressInfo;
    process.env['OPS_APP_WEBHOOK_URL'] = `http://127.0.0.1:${port}/hooks`;
    process.env['OUTBOUND_HMAC_SECRET'] = secret;
    process.env['INBOUND_HMAC_SECRET'] = inbound;
    ({ app, prisma } = await createTestApp((builder) =>
      builder
        .overrideProvider(OUTBOUND_OPTIONS)
        .useValue({ retryWaitsMs: [20, 20, 20], timeoutMs: 400, fetch }),
    ));
  });

  afterAll(async () => {
    await app?.close();
    receiver?.closeAllConnections();
    receiver?.close();
    names.forEach((name, i) => (process.env[name] = previous[i] ?? ''));
  });

  beforeEach(async () => {
    await seed(prisma);
    // So that nothing of the test before is still on its way.
    await pause(100);
    received.length = 0;
    answers.length = 0;
  });

  const until = async (count: number) => {
    for (let i = 0; i < 300 && received.length < count; i++) await pause(10);
    expect(received.length).toBeGreaterThanOrEqual(count);
  };

  const cancel = async (id: string = JOB_IDS.fixwell.assigned) =>
    request(app.getHttpServer())
      .post(`/jobs/${id}/status`)
      .set(await asCompany('fixwell'))
      .send({ status: 'CANCELLED' })
      .expect(200);

  it('arrives signed, in the shape of the contract', async () => {
    await cancel();
    await until(1);
    const [first] = received;
    expect(first?.path).toBe('/hooks');
    expect(verify(secret, first!.headers, first!.body, Date.now())).toBe('ok');
    expect(first?.headers['x-fixwell-event']).toBe('job.status_changed');
    const event = JSON.parse(String(first?.body)) as {
      data: { job: object };
    };
    expect(event).toMatchObject({
      type: 'job.status_changed',
      source: 'dispatch-api',
      data: {
        company: 'fixwell',
        job: {
          reference: 'FW-1003',
          status: 'CANCELLED',
          technicianEmail: 'tessa.marlowe@example.com',
        },
      },
    });
    const contract = JSON.parse(
      readFileSync('contracts/job.status_changed.webhook.json', 'utf8'),
    ) as Contract;
    expect(Object.keys(event).toSorted()).toEqual(contract.required.toSorted());
    expect(Object.keys(event.data).toSorted()).toEqual(
      contract.properties.data.required.toSorted(),
    );
    expect(Object.keys(event.data.job).toSorted()).toEqual(
      contract.properties.data.properties.job.required.toSorted(),
    );
  });

  it('tries 4 times against a failing receiver, the change already answered', async () => {
    answers.push(500, 500, 500, 500);
    await cancel();
    await until(4);
    await pause(150);
    expect(received).toHaveLength(4);
  });

  it('does not hold a status change for a receiver that never answers', async () => {
    answers.push('hang', 'hang', 'hang', 'hang');
    const before = performance.now();
    await cancel();
    await cancel(JOB_IDS.fixwell.unassigned);
    // Under the time one request to the receiver is given.
    expect(performance.now() - before).toBeLessThan(400);
    // Each event is given up on in turn.
    await until(5);
  });

  it('does not follow a redirect', async () => {
    answers.push(307);
    await cancel();
    await until(2);
    await pause(100);
    expect(received.map((r) => r.path)).toEqual(['/hooks', '/hooks']);
  });

  it('tries once when refused, and sends the next event at once', async () => {
    answers.push(422);
    await cancel();
    await cancel(JOB_IDS.fixwell.unassigned);
    await until(2);
    await pause(150);
    expect(received.map((r) => /FW-\d+/.exec(String(r.body))?.[0])).toEqual([
      'FW-1003',
      'FW-1014',
    ]);
  });

  it('sends nothing the simulator changes', async () => {
    const jobs = app.get(JobsService);
    await changedBy('simulator', () =>
      jobs.changeStatus(
        COMPANIES[0]?.id ?? '',
        JOB_IDS.fixwell.assigned,
        'CANCELLED',
      ),
    );
    await cancel(JOB_IDS.fixwell.unassigned);
    await until(1);
    await pause(150);
    expect(received).toHaveLength(1);
    expect(String(received[0]?.body)).toContain('FW-1014');
  });

  it('does not send back what an inbound event assigned', async () => {
    const value = JSON.parse(
      readFileSync('test/fixtures/job-assigned.json', 'utf8'),
    ) as { id: string };
    value.id = randomUUID();
    const body = JSON.stringify(value);
    const at = String(Math.floor(Date.now() / 1000));
    const res = await request(app.getHttpServer())
      .post('/events/job-assigned')
      .set({
        'content-type': 'application/json',
        'x-fixwell-event': 'job.assigned',
        'x-fixwell-timestamp': at,
        'x-fixwell-signature': sign(inbound, at, Buffer.from(body)),
      })
      .send(body)
      .expect(200);
    await pause(150);
    expect(received).toHaveLength(0);

    // A later change of the same job is sent.
    await cancel((res.body as { jobId: string }).jobId);
    await until(1);
    expect(String(received[0]?.body)).toContain('"status":"CANCELLED"');
  });
});
