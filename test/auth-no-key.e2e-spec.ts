// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';
import { READS, WRITES } from './helpers/routes.js';

describe('authentication with no public key', () => {
  const previousKey = process.env['JWT_PUBLIC_KEY'];
  let app: NestExpressApplication;
  let warnings: unknown[];

  beforeAll(async () => {
    // Empty rather than deleted: a developer's .env file cannot fill it then.
    process.env['JWT_PUBLIC_KEY'] = '';
    warnings = [];
    jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation((message: unknown) => {
        warnings.push(message);
      });
    const testApp = await createTestApp();
    app = testApp.app;
    // With no company in the database the token would be refused anyway.
    await seed(testApp.prisma);
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
    process.env['JWT_PUBLIC_KEY'] = previousKey;
  });

  const http = () => request(app.getHttpServer());

  it('refuses every protected route, a well-formed token included', async () => {
    const headers = await asCompany('fixwell');
    const calls = [
      ...READS.map((path) => http().get(path).set(headers)),
      ...WRITES.map(([method, path, body]) =>
        http()[method](path).set(headers).send(body),
      ),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ statusCode: 401, message: 'Unauthorized' });
      expect(res.headers['www-authenticate']).toBe('Bearer');
    }
  });

  it('keeps the public routes open', async () => {
    await http().get('/health').expect(200);
    await http().get('/docs-json').expect(200);
  });

  it('warned about the missing key once', () => {
    expect(
      warnings.filter((w) => String(w).includes('JWT_PUBLIC_KEY')),
    ).toHaveLength(1);
  });
});
