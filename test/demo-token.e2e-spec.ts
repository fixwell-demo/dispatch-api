// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { seed } from '../src/seed/seed.js';
import { createTestApp } from './helpers/app.js';
import { READS, WRITES } from './helpers/routes.js';

interface Document {
  paths: Record<
    string,
    Record<string, { security?: object[]; responses: Record<string, unknown> }>
  >;
}

describe('demo tokens', () => {
  const previous = process.env['DEMO_TOKENS_ENABLED'];
  let app: NestExpressApplication;

  // A fresh app for each test: each has its own rate limit counters.
  beforeEach(async () => {
    process.env['DEMO_TOKENS_ENABLED'] = 'true';
    const testApp = await createTestApp();
    app = testApp.app;
    await seed(testApp.prisma);
  });

  afterEach(async () => {
    await app?.close();
  });

  afterAll(() => {
    process.env['DEMO_TOKENS_ENABLED'] = previous;
  });

  const http = () => request(app.getHttpServer());
  const ask = (body: object) => http().post('/demo/token').send(body);
  const headersFor = async (company: string) => {
    const res = await ask({ company }).expect(201);
    return { authorization: `Bearer ${res.body.token as string}` };
  };

  it('answers 201 with a token that lists technicians', async () => {
    const res = await ask({ company: 'harbourline' }).expect(201);
    expect(res.body).toEqual({
      token: expect.any(String),
      expiresAt: expect.any(String),
      company: 'harbourline',
    });
    const { exp = 0 } = decodeJwt(res.body.token as string);
    expect(res.body.expiresAt).toBe(new Date(exp * 1000).toISOString());
    const list = await http()
      .get('/technicians')
      .set('authorization', `Bearer ${res.body.token as string}`)
      .expect(200);
    expect(list.body.total).toBeGreaterThan(0);
  });

  it('reads every route of its company and writes none', async () => {
    const headers = await headersFor('fixwell');
    for (const path of READS) {
      await http().get(path).set(headers).expect(200);
    }
    for (const [method, path, body] of WRITES) {
      const res = await http()[method](path).set(headers).send(body);
      expect([path, res.status]).toEqual([path, 403]);
    }
  });

  it.each([
    ['an unknown company', { company: 'unknown' }],
    ['no company', {}],
    ['a list', { company: ['fixwell'] }],
    ['an extra field', { company: 'fixwell', scope: 'dispatch:write' }],
  ])('answers 400 for %s', async (_label, body) => {
    await ask(body).expect(400);
  });

  it('answers 429 to the eleventh request in a minute', async () => {
    for (let i = 0; i < 10; i++) await ask({ company: 'fixwell' }).expect(201);
    const res = await ask({ company: 'fixwell' }).expect(429);
    expect(res.body).toEqual({
      statusCode: 429,
      message: 'Too Many Requests',
    });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(
      Object.keys(res.headers).filter((h) => h.startsWith('retry-after-')),
    ).toEqual([]);
    // The limit is this route's own.
    await http().get('/health').expect(200);
  });

  it('is documented as a public route', async () => {
    const document = (await http().get('/docs-json')).body as Document;
    const operation = document.paths['/demo/token']?.['post'];
    expect(operation?.security).toBeUndefined();
    expect(Object.keys(operation?.responses ?? {})).toEqual([
      '201',
      '400',
      '404',
      '429',
    ]);
  });
});
