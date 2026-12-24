import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';
import { job } from './helpers/routes.js';

describe('rate limit of the proposed slots', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const testApp = await createTestApp();
    app = testApp.app;
    await seed(testApp.prisma);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('allows 20 a minute and leaves the other routes alone', async () => {
    const headers = await asCompany('fixwell');
    const http = () => request(app.getHttpServer());
    const slots = () => http().get(`/jobs/${job}/slots`).set(headers);
    for (let i = 0; i < 20; i++) await slots().expect(200);
    const res = await slots().expect(429);
    expect(res.body).toEqual({ statusCode: 429, message: 'Too Many Requests' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(res.headers).not.toHaveProperty('retry-after-slots');
    await http().get('/jobs').set(headers).expect(200);
  });
});
