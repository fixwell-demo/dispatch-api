// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TrackingGateway } from '../src/tracking/tracking.gateway.js';
import { createTestApp } from './helpers/app.js';
import { baseUrl } from './helpers/socket.js';

describe('tracking socket, all addresses together', () => {
  const previous = {
    max: process.env['WS_MAX_CONNECTIONS'],
    hops: process.env['TRUST_PROXY_HOPS'],
  };
  let app: NestExpressApplication;
  let url: string;

  beforeAll(() => {
    process.env['WS_MAX_CONNECTIONS'] = '12';
    // So that each request can come from an address of its own.
    process.env['TRUST_PROXY_HOPS'] = '1';
  });

  afterAll(() => {
    process.env['WS_MAX_CONNECTIONS'] = previous.max;
    process.env['TRUST_PROXY_HOPS'] = previous.hops;
  });

  beforeEach(async () => {
    ({ app } = await createTestApp());
    url = await baseUrl(app);
  });

  afterEach(async () => {
    await app?.close();
  });

  const engine = () => app.get(TrackingGateway).namespace.server.engine;
  const handshake = (_: unknown, n: number) =>
    fetch(`${url}/socket.io/?EIO=4&transport=polling`, {
      headers: { 'x-forwarded-for': `203.0.113.${n + 1}` },
    });

  it('refuses a connection over the maximum', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      statuses.push((await handshake(null, i)).status);
    }
    expect(statuses).toEqual([
      ...Array<number>(12).fill(200),
      ...Array<number>(8).fill(403),
    ]);
    expect(engine().clientsCount).toBe(12);
  });

  it('holds the maximum against requests sent at once', async () => {
    await Promise.all(Array.from({ length: 30 }, handshake));
    expect(engine().clientsCount).toBeLessThanOrEqual(12);
  });
});
