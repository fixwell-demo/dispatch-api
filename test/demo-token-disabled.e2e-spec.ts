// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';

describe('demo tokens, not enabled', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    { company: 'fixwell' },
    { company: 'unknown' },
    { anything: true },
    {},
  ])('answers 404 to %j', async (body) => {
    const res = await request(app.getHttpServer())
      .post('/demo/token')
      .send(body)
      .expect(404);
    expect(res.body).toEqual({ statusCode: 404, message: 'Not Found' });
  });
});
