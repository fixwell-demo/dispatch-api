// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

describe('GET /health with the database down', () => {
  const previousUrl = process.env['DATABASE_URL'];
  let app: NestExpressApplication;

  beforeAll(async () => {
    process.env['DATABASE_URL'] =
      'postgresql://dispatch:local-dev-only@127.0.0.1:1/dispatch_test';
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
    process.env['DATABASE_URL'] = previousUrl;
  });

  it('still boots and answers 503 quickly', async () => {
    const startedAt = Date.now();
    const res = await request(app.getHttpServer()).get('/health');
    expect(Date.now() - startedAt).toBeLessThan(5000);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'error', db: 'down' });
  });
});
