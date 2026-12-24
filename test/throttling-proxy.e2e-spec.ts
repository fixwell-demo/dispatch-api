// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';

describe('rate limits behind one trusted proxy', () => {
  const previous = {
    all: process.env['RATE_LIMIT_PER_MINUTE'],
    hops: process.env['TRUST_PROXY_HOPS'],
  };
  let app: NestExpressApplication;

  beforeAll(async () => {
    process.env['RATE_LIMIT_PER_MINUTE'] = '2';
    process.env['TRUST_PROXY_HOPS'] = '1';
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app?.close();
    process.env['RATE_LIMIT_PER_MINUTE'] = previous.all;
    process.env['TRUST_PROXY_HOPS'] = previous.hops;
  });

  // The proxy appends the address it saw; anything before it is the client's own.
  const from = (forwardedFor: string) =>
    request(app.getHttpServer())
      .get('/jobs')
      .set('X-Forwarded-For', forwardedFor);

  it('gives each client behind the proxy its own budget', async () => {
    await from('203.0.113.1').expect(401);
    await from('203.0.113.1').expect(401);
    await from('203.0.113.1').expect(429);
    await from('203.0.113.2').expect(401);
  });

  it('gives no new budget for an address the client adds itself', async () => {
    await from('203.0.113.3').expect(401);
    await from('198.51.100.1, 203.0.113.3').expect(401);
    await from('198.51.100.2, 203.0.113.3').expect(429);
  });
});
