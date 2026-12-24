import { jest } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { type ChangeOrigin } from '../events/change-origin.js';
import { EventBus } from '../events/event-bus.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OutboundDispatcher } from './outbound.dispatcher.js';
import { verify } from './signature.js';

const secret = randomBytes(32).toString('hex');
const URL_ = 'https://ops.example/hooks';

type Init = RequestInit & { headers: Record<string, string>; body: string };

const pause = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) await pause();
  expect(condition()).toBe(true);
}

/** Answers nothing until aborted. */
const hang = (_url: unknown, init?: RequestInit): Promise<Response> =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  });

describe('OutboundDispatcher', () => {
  const started: OutboundDispatcher[] = [];
  const events = new EventBus();

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const dispatcher of started.splice(0)) {
      await dispatcher.onModuleDestroy();
    }
    jest.restoreAllMocks();
  });

  const create = (
    fetchImpl: typeof fetch,
    {
      env = { OPS_APP_WEBHOOK_URL: URL_, OUTBOUND_HMAC_SECRET: secret },
      timeoutMs = 1000,
      lookUp = async () => ({ slug: 'fixwell' }),
    }: {
      env?: Partial<Env>;
      timeoutMs?: number;
      lookUp?: () => Promise<{ slug: string } | null>;
    } = {},
  ) => {
    const config = {
      get: (name: keyof Env) => env[name],
    } as unknown as ConfigService<Env, true>;
    const prisma = {
      company: { findUnique: lookUp },
      technician: {
        findFirst: async () => ({ email: 'jonah.penrose@example.com' }),
      },
    } as unknown as PrismaService;
    const dispatcher = new OutboundDispatcher(config, events, prisma, {
      retryWaitsMs: [1, 1, 1],
      timeoutMs,
      fetch: fetchImpl,
    });
    dispatcher.onModuleInit();
    started.push(dispatcher);
    return dispatcher;
  };

  const publish = (
    reference = 'FW-1014',
    technicianId: string | null = 't',
    origin: ChangeOrigin = 'api',
  ) =>
    events.publish({
      type: 'job.status_changed',
      origin,
      companyId: 'c',
      job: { id: 'j', reference, status: 'ASSIGNED', technicianId },
      at: '2026-12-24T09:00:00.000Z',
    });

  const answering = (...statuses: number[]) =>
    jest.fn<typeof fetch>(
      async () => new Response(null, { status: statuses.shift() ?? 200 }),
    );

  const sent = (fetchImpl: ReturnType<typeof answering>) =>
    fetchImpl.mock.calls.map(([url, init]) => ({ url, ...(init as Init) }));

  it('posts a signed envelope', async () => {
    const fetchImpl = answering();
    create(fetchImpl);
    publish();
    await until(() => fetchImpl.mock.calls.length === 1);
    const [call] = sent(fetchImpl);
    expect(call?.url).toBe(URL_);
    expect(call?.method).toBe('POST');
    expect(call?.redirect).toBe('error');
    const envelope = JSON.parse(call?.body ?? '') as Record<string, unknown>;
    expect(envelope).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      type: 'job.status_changed',
      version: 1,
      occurred_at: '2026-12-24T09:00:00.000Z',
      source: 'dispatch-api',
      data: {
        company: 'fixwell',
        job: {
          reference: 'FW-1014',
          status: 'ASSIGNED',
          technicianEmail: 'jonah.penrose@example.com',
        },
      },
    });
    expect(call?.headers).toEqual({
      'content-type': 'application/json',
      'user-agent': 'fixwell-dispatch-api',
      'x-fixwell-event': 'job.status_changed',
      'x-fixwell-delivery': expect.stringMatching(/^[0-9a-f-]{36}$/),
      'x-fixwell-timestamp': expect.stringMatching(/^\d+$/),
      'x-fixwell-signature': expect.any(String),
    });
    expect(
      verify(secret, call!.headers, Buffer.from(call!.body), Date.now()),
    ).toBe('ok');
  });

  it('sends a null e-mail for a job without a technician', async () => {
    const fetchImpl = answering();
    create(fetchImpl);
    publish('FW-1014', null);
    await until(() => fetchImpl.mock.calls.length === 1);
    expect(sent(fetchImpl)[0]?.body).toContain('"technicianEmail":null');
  });

  it('retries with the same body and a new delivery id', async () => {
    const fetchImpl = answering(500, 429);
    create(fetchImpl);
    publish();
    await until(() => fetchImpl.mock.calls.length === 3);
    await pause(30);
    const calls = sent(fetchImpl);
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((call) => call.body)).size).toBe(1);
    expect(
      new Set(calls.map((call) => call.headers['x-fixwell-delivery'])).size,
    ).toBe(3);
  });

  it('gives up after 4 attempts and goes on to the next event', async () => {
    const fetchImpl = answering(500, 500, 500, 500);
    create(fetchImpl);
    publish('FW-1001');
    publish('FW-1002');
    await until(() => fetchImpl.mock.calls.length === 5);
    await pause(30);
    expect(
      sent(fetchImpl).map((call) => /FW-\d+/.exec(call.body)?.[0]),
    ).toEqual(['FW-1001', 'FW-1001', 'FW-1001', 'FW-1001', 'FW-1002']);
  });

  it('times a silent receiver out, 4 times', async () => {
    const fetchImpl = jest.fn<typeof fetch>(hang);
    create(fetchImpl, { timeoutMs: 5 });
    publish();
    await until(() => fetchImpl.mock.calls.length === 4);
    await pause(30);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('retries when the look-up fails', async () => {
    const fetchImpl = answering();
    let calls = 0;
    create(fetchImpl, {
      lookUp: async () => {
        if (calls++ === 0) throw new Error('database away');
        return { slug: 'fixwell' };
      },
    });
    publish();
    await until(() => fetchImpl.mock.calls.length === 1);
  });

  it('holds 200 events, the oldest dropped with one warning', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const dispatcher = create(jest.fn<typeof fetch>(hang));
    // The first is taken off the queue at once.
    for (let i = 0; i < 251; i++) publish(`FW-${2000 + i}`);
    expect(dispatcher.queued).toBe(200);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stops at shutdown, in the middle of a request', async () => {
    const fetchImpl = jest.fn<typeof fetch>(hang);
    const dispatcher = create(fetchImpl, { timeoutMs: 60_000 });
    publish();
    publish();
    await until(() => fetchImpl.mock.calls.length === 1);
    await dispatcher.onModuleDestroy();
    publish();
    await pause(20);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(dispatcher.queued).toBe(0);
  });

  it('sends nothing when not configured', async () => {
    const fetchImpl = answering();
    create(fetchImpl, { env: {} });
    publish();
    await pause(20);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([400, 401, 404, 409, 422])(
    'does not retry an answer of %s, and sends the next at once',
    async (status) => {
      const debug = jest
        .spyOn(Logger.prototype, 'debug')
        .mockImplementation(() => {});
      const fetchImpl = answering(status);
      create(fetchImpl);
      publish('FW-1001');
      publish('FW-1002');
      await until(() => fetchImpl.mock.calls.length === 2);
      await pause(30);
      expect(
        sent(fetchImpl).map((call) => /FW-\d+/.exec(call.body)?.[0]),
      ).toEqual(['FW-1001', 'FW-1002']);
      expect(debug).toHaveBeenCalledTimes(1);
    },
  );

  it.each([408, 429, 503])('retries an answer of %s', async (status) => {
    const fetchImpl = answering(status);
    create(fetchImpl);
    publish();
    await until(() => fetchImpl.mock.calls.length === 2);
  });

  it('sends only what was changed through the REST routes', async () => {
    const fetchImpl = answering();
    create(fetchImpl);
    publish('FW-1001', 't', 'simulator');
    publish('FW-1002', 't', 'event');
    publish('FW-1003');
    await until(() => fetchImpl.mock.calls.length === 1);
    await pause(20);
    expect(
      sent(fetchImpl).map((call) => /FW-\d+/.exec(call.body)?.[0]),
    ).toEqual(['FW-1003']);
  });
});
