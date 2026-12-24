// Separate file on purpose, as for the production test: ConfigModule reads the
// environment when AppModule is first imported.
import { tmpdir } from 'node:os';
import { jest } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';

describe('authentication with NODE_ENV unset', () => {
  const previousNodeEnv = process.env['NODE_ENV'];
  let app: NestExpressApplication;

  beforeAll(async () => {
    // ConfigModule would otherwise fill the gap from a developer's .env file.
    const cwd = jest.spyOn(process, 'cwd').mockReturnValue(tmpdir());
    delete process.env['NODE_ENV'];
    try {
      const testApp = await createTestApp();
      app = testApp.app;
      // With no company in the database the header would be refused anyway.
      await seed(testApp.prisma);
    } finally {
      cwd.mockRestore();
    }
  });

  afterAll(async () => {
    await app?.close();
    process.env['NODE_ENV'] = previousNodeEnv;
  });

  const http = () => request(app.getHttpServer());

  it('refuses the development header', async () => {
    await http().get('/technicians').set(asCompany('fixwell')).expect(401);
  });

  it('keeps the health check open', async () => {
    await http().get('/health').expect(200);
  });
});
