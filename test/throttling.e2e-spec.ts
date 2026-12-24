// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import type { NestExpressApplication } from '@nestjs/platform-express';
import request, { type Response } from 'supertest';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';
import { job, technician, WRITES } from './helpers/routes.js';

describe('rate limits', () => {
  const previous = {
    all: process.env['RATE_LIMIT_PER_MINUTE'],
    writes: process.env['RATE_LIMIT_WRITES_PER_MINUTE'],
  };
  let app: NestExpressApplication;

  beforeAll(() => {
    process.env['RATE_LIMIT_PER_MINUTE'] = '5';
    process.env['RATE_LIMIT_WRITES_PER_MINUTE'] = '2';
  });

  // A new app per test: the counters live in its memory.
  beforeEach(async () => {
    const testApp = await createTestApp();
    app = testApp.app;
    await seed(testApp.prisma);
  });

  afterEach(async () => {
    await app?.close();
  });

  afterAll(() => {
    process.env['RATE_LIMIT_PER_MINUTE'] = previous.all;
    process.env['RATE_LIMIT_WRITES_PER_MINUTE'] = previous.writes;
  });

  const http = () => request(app.getHttpServer());

  const expectLimited = (res: Response) => {
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ statusCode: 429, message: 'Too Many Requests' });
    const retryAfter = res.headers['retry-after'];
    expect(retryAfter).toMatch(/^\d+$/);
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
    expect(Number(retryAfter)).toBeLessThanOrEqual(60);
    expect(res.headers).not.toHaveProperty('retry-after-writes');
  };

  it('answers 429 with Retry-After once the limit is used up', async () => {
    const headers = await asCompany('fixwell');
    for (let i = 0; i < 5; i++) {
      await http().get('/jobs').set(headers).expect(200);
    }
    expectLimited(await http().get('/jobs').set(headers));
  });

  // supertest connects from loopback, as the container's own health check does.
  it('never limits the health check from loopback', async () => {
    for (let i = 0; i < 20; i++) await http().get('/health').expect(200);
    // Nor does it use up the budget of the other routes.
    for (let i = 0; i < 5; i++) await http().get('/jobs').expect(401);
    expectLimited(await http().get('/jobs'));
    await http().get('/health').expect(200);
  });

  // 429 and not 401: the limit is checked before the token is.
  it('counts failed authentication and refuses before checking it', async () => {
    for (let i = 0; i < 5; i++) await http().get('/jobs').expect(401);
    const res = await http().get('/jobs');
    expectLimited(res);
    expect(res.headers).not.toHaveProperty('www-authenticate');
  });

  it('gives a client one budget for all routes', async () => {
    const headers = await asCompany('fixwell');
    await http().get('/jobs').expect(401);
    await http().get('/technicians').expect(401);
    await http().get(`/jobs/${job}`).set(headers).expect(200);
    await http().get('/technicians').set(headers).expect(200);
    await http()
      .get('/jobs/0193f000-0000-7000-8000-00000000ffff')
      .set(headers)
      .expect(404);
    expectLimited(await http().get(`/technicians/${technician}`).set(headers));
  });

  it('ignores X-Forwarded-For when no proxy hop is trusted', async () => {
    for (let i = 0; i < 5; i++) {
      await http()
        .get('/jobs')
        .set('X-Forwarded-For', `203.0.113.${i}`)
        .expect(401);
    }
    expectLimited(
      await http().get('/jobs').set('X-Forwarded-For', '203.0.113.99'),
    );
  });

  it('limits writes more strictly, across the write routes', async () => {
    const headers = await asCompany('fixwell');
    const [create, update] = WRITES;
    if (!create || !update) throw new Error('no write routes');
    await http().post(create[1]).set(headers).send(create[2]).expect(201);
    await http().patch(update[1]).set(headers).send(update[2]).expect(200);
    for (const [method, path, body] of [create, update]) {
      expectLimited(await http()[method](path).set(headers).send(body));
    }
    await http().get('/technicians').set(headers).expect(200);
  });

  it('counts unauthenticated writes against the write limit', async () => {
    for (let i = 0; i < 2; i++) await http().post('/jobs').expect(401);
    expectLimited(await http().post('/jobs'));
  });
});
