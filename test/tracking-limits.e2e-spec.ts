// Separate file on purpose: each test boots its own app, so that no test
// inherits the connections or the rate limit counts of another.
import { jest } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { TokenVerifier } from '../src/auth/token-verifier.js';
import { seed } from '../src/seed/seed.js';
import { TrackingGateway } from '../src/tracking/tracking.gateway.js';
import { TrafficLimits } from '../src/tracking/traffic-limits.js';
import { createTestApp } from './helpers/app.js';
import {
  joinMessage,
  LEAVE_MESSAGE,
  rawSocket,
  type RawSocket,
} from './helpers/raw-socket.js';
import { baseUrl, connectSocket } from './helpers/socket.js';
import { signToken } from './helpers/tokens.js';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const LOCAL = '127.0.0.1';

async function until(condition: () => boolean, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error('Timed out');
    await pause(10);
  }
}

describe('tracking socket limits', () => {
  let app: NestExpressApplication;
  let limits: TrafficLimits;
  let url: string;
  const raws: RawSocket[] = [];

  beforeEach(async () => {
    const testApp = await createTestApp();
    app = testApp.app;
    await seed(testApp.prisma);
    limits = app.get(TrafficLimits);
    url = await baseUrl(app);
  });

  afterEach(async () => {
    for (const raw of raws.splice(0)) raw.destroy();
    jest.restoreAllMocks();
    await app?.close();
  }, 10_000);

  const engine = () => app.get(TrackingGateway).namespace.server.engine;

  const open = async () => {
    const raw = await rawSocket(url);
    raws.push(raw);
    return raw;
  };

  const joined = async () => {
    const raw = await open();
    raw.send(joinMessage(await signToken()));
    await until(() => raw.messages.some((m) => m.includes('snapshot')));
    return raw;
  };

  const polling = (query = '') =>
    `${url}/socket.io/?EIO=4&transport=polling${query}`;
  const handshake = () => fetch(polling());
  const sidOf = async (response: Response) =>
    (JSON.parse((await response.text()).slice(1)) as { sid: string }).sid;

  describe('leaving the namespace', () => {
    it('closes the connection underneath and frees the slot', async () => {
      const raw = await joined();
      expect(limits.sockets.count(LOCAL)).toBe(1);
      raw.send(LEAVE_MESSAGE);
      await raw.closed;
      await until(() => limits.sockets.count(LOCAL) === 0);
      expect(engine().clientsCount).toBe(0);
    });

    it('frees the slot only once the connection has closed', async () => {
      const sid = await sidOf(await handshake());
      const post = (body: string) =>
        fetch(polling(`&sid=${sid}`), { method: 'POST', body });
      await post(joinMessage(await signToken()));
      await until(() => limits.sockets.count(LOCAL) === 1);
      await pause(100);
      // With no poll waiting, what is queued for the client holds the close.
      await post(LEAVE_MESSAGE);
      await pause(200);
      expect(limits.sockets.count(LOCAL)).toBe(1);
      await until(() => limits.sockets.count(LOCAL) === 0, 4000);
      expect(engine().clientsCount).toBe(0);
    });
  });

  describe('client messages', () => {
    /** The decoder Socket.IO parses packets with. */
    const decoder = () =>
      (
        app.get(TrackingGateway).namespace.server as unknown as {
          _parser: { Decoder: { prototype: { add(data: unknown): void } } };
        }
      )._parser.Decoder.prototype;

    const event = `42/tracking,["x",${'['.repeat(400)}${']'.repeat(400)}]`;

    // Would fail if a new Engine.IO emitted `packet` after `data`, or Socket.IO
    // listened elsewhere: the event would then be parsed.
    it('closes on an event without parsing it, and frees the slot', async () => {
      const raw = await joined();
      const add = jest.spyOn(decoder(), 'add');
      raw.send(event, event, event);
      await raw.closed;
      await until(() => limits.sockets.count(LOCAL) === 0);
      expect(engine().clientsCount).toBe(0);
      expect(add).not.toHaveBeenCalled();
    });

    it('closes on a binary message without parsing it', async () => {
      const raw = await joined();
      const add = jest.spyOn(decoder(), 'add');
      raw.sendBinary(Buffer.from('0'));
      await raw.closed;
      await until(() => engine().clientsCount === 0);
      expect(add).not.toHaveBeenCalled();
    });

    it('closes on an event sent by polling', async () => {
      const sid = await sidOf(await handshake());
      const post = (body: string) =>
        fetch(polling(`&sid=${sid}`), { method: 'POST', body });
      await post(joinMessage(await signToken()));
      await until(() => limits.sockets.count(LOCAL) === 1);
      const add = jest.spyOn(decoder(), 'add');
      // Two packets in one body: neither is parsed.
      await post(`${event}\u001e${event}`).catch(() => undefined);
      await until(() => engine().clientsCount === 0);
      await until(() => limits.sockets.count(LOCAL) === 0);
      expect(add).not.toHaveBeenCalled();
    });

    it.each([['websocket' as const], ['polling' as const]])(
      'keeps a client that only listens, starting with %s',
      async (first) => {
        const { opts } = engine() as unknown as {
          opts: { pingInterval: number; pingTimeout: number };
        };
        opts.pingInterval = 200;
        opts.pingTimeout = 200;
        const socket = await connectSocket(app, {
          token: await signToken(),
          client: {
            transports:
              first === 'polling' ? ['polling', 'websocket'] : ['websocket'],
          },
        });
        await pause(1500);
        expect(socket.connected).toBe(true);
        expect(socket.io.engine.transport.name).toBe('websocket');
        socket.disconnect();
      },
    );
  });

  describe('upgrades of one session', () => {
    it('hold no more connections than an address may have', async () => {
      const server: Duplex[] = [];
      (app.getHttpServer() as Server).on('upgrade', (_request, socket) =>
        server.push(socket as Duplex),
      );
      const sid = await sidOf(await handshake());
      const attempts = await Promise.allSettled(
        Array.from({ length: 40 }, () => rawSocket(url, { sid })),
      );
      for (const attempt of attempts) {
        if (attempt.status === 'fulfilled') raws.push(attempt.value);
      }
      await pause(200);
      expect(server).toHaveLength(40);
      const open = () => server.filter((socket) => !socket.destroyed).length;
      expect(open()).toBeGreaterThan(0);
      expect(open()).toBeLessThanOrEqual(15);
      // What closes gives its place back.
      for (const raw of raws.splice(0)) raw.destroy();
      await until(() => open() === 0);
      await joined();
    });
  });

  describe('refused joins', () => {
    it.each([
      ['a bad token', () => Promise.resolve(joinMessage('nonsense'))],
      [
        'the default namespace',
        async () => joinMessage(await signToken(), '/'),
      ],
    ])('close the connection after %s', async (_label, message) => {
      const raw = await open();
      raw.send(await message());
      await raw.closed;
      expect(raw.messages.join()).toContain('Unauthorized');
      await until(() => engine().clientsCount === 0);
    });

    it('close the connection after a namespace there is not', async () => {
      const raw = await open();
      raw.send(joinMessage(await signToken(), '/nowhere'));
      const started = Date.now();
      await raw.closed;
      expect(Date.now() - started).toBeLessThan(2000);
      expect(raw.messages.join()).toContain('Invalid namespace');
    });

    it('close the connection over the socket limit', async () => {
      for (let i = 0; i < 10; i++) await joined();
      const raw = await open();
      raw.send(joinMessage(await signToken()));
      await raw.closed;
      expect(raw.messages.join()).toContain('Too many connections');
      await until(() => engine().clientsCount === 10);
    });

    it.each(['/tracking', '/nowhere'])(
      'cut off a burst of joins to %s',
      async (namespace) => {
        const verify = jest.spyOn(app.get(TokenVerifier), 'verify');
        const raw = await open();
        const bad = joinMessage('nonsense', namespace);
        raw.send(...Array<string>(500).fill(bad));
        await raw.closed;
        await until(() => engine().clientsCount === 0);
        expect(verify.mock.calls.length).toBeLessThanOrEqual(30);
        expect(raw.messages.length).toBeLessThanOrEqual(31);
      },
    );
  });

  describe('sessions per address', () => {
    it('refuses polling sessions above the cap', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 25; i++) statuses.push((await handshake()).status);
      expect(statuses.filter((status) => status === 200)).toHaveLength(15);
      expect(statuses.slice(15)).toEqual(Array(10).fill(403));
      expect(engine().clientsCount).toBe(15);
    });

    it('holds the cap against requests sent at once', async () => {
      await Promise.all(Array.from({ length: 30 }, handshake));
      expect(engine().clientsCount).toBeLessThanOrEqual(15);
    });

    it('limits how fast an address joins and leaves', async () => {
      const token = await signToken();
      for (let i = 0; i < 30; i++) {
        (await connectSocket(app, { token })).disconnect();
      }
      await expect(connectSocket(app, { token })).rejects.toThrow(
        'websocket error',
      );
      await expect(handshake()).resolves.toMatchObject({ status: 403 });
    }, 15_000);

    it('closes what has not joined in time', async () => {
      const raw = await open();
      await handshake();
      expect(engine().clientsCount).toBe(2);
      const started = Date.now();
      await raw.closed;
      await until(() => engine().clientsCount === 0);
      expect(Date.now() - started).toBeGreaterThan(9000);
      expect(Date.now() - started).toBeLessThan(13_000);
    }, 20_000);
  });

  it.each([
    ['a polling handshake', '/socket.io/?EIO=4&transport=polling'],
    ['the client script', '/socket.io/socket.io.js'],
    ['a refused request', '/socket.io/?EIO=4&transport=nope'],
  ])('puts the security headers on %s', async (_label, path) => {
    const res = await fetch(`${url}${path}`);
    expect(res.headers.get('x-robots-tag')).toBe(
      'noindex, nofollow, noarchive',
    );
    expect(res.headers.get('content-security-policy')).toContain(
      "default-src 'self'",
    );
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('shuts down although a peer never answers the close', async () => {
    await joined();
    const started = Date.now();
    await app.close();
    expect(Date.now() - started).toBeLessThan(5000);
  }, 40_000);
});
