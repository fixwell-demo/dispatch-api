// With neither direction configured, as `setup-e2e.ts` leaves the variables.
import { jest } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { JOB_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';

describe('events, not configured', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const testApp = await createTestApp();
    app = testApp.app;
    await seed(testApp.prisma);
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  // More than the route's own limit allows, which is not counted when off.
  it('answers 404 to inbound events', async () => {
    for (let i = 0; i < 62; i++) {
      const res = await request(app.getHttpServer())
        .post('/events/job-assigned')
        .send({ anything: true })
        .expect(404);
      expect(res.body).toEqual({ statusCode: 404, message: 'Not Found' });
    }
  });

  it('sends nothing out', async () => {
    const sent = jest.spyOn(globalThis, 'fetch');
    await request(app.getHttpServer())
      .post(`/jobs/${JOB_IDS.fixwell.assigned}/status`)
      .set(await asCompany('fixwell'))
      .send({ status: 'CANCELLED' })
      .expect(200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).not.toHaveBeenCalled();
  });
});
