import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import type { Request } from 'express';
import { HealthController } from '../health/health.controller.js';
import { isLoopbackPeer } from './loopback.js';
import { RateLimitGuard } from './rate-limit.guard.js';

const fakeRequest = (remoteAddress: string | undefined, spoofed?: string) =>
  ({
    method: 'GET',
    // What `trust proxy` would make of the header.
    ip: spoofed ?? remoteAddress,
    headers: spoofed ? { 'x-forwarded-for': spoofed } : {},
    socket: { remoteAddress },
  }) as unknown as Request;

describe('isLoopbackPeer', () => {
  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('takes %s', (address) => {
    expect(isLoopbackPeer(fakeRequest(address))).toBe(true);
  });

  it.each(['172.18.0.1', '203.0.113.9', '::ffff:10.0.0.1', undefined])(
    'refuses %s',
    (address) => {
      expect(isLoopbackPeer(fakeRequest(address))).toBe(false);
    },
  );

  it('believes the connection and not X-Forwarded-For', () => {
    expect(isLoopbackPeer(fakeRequest('203.0.113.9', '127.0.0.1'))).toBe(false);
  });
});

describe('RateLimitGuard', () => {
  class Other {
    check(): void {}
  }

  const limitOfOne = async (
    controller: { prototype: { check: () => unknown } },
    request: Request,
  ) => {
    const storage = new ThrottlerStorageService();
    const guard = new RateLimitGuard(
      [{ ttl: 60_000, limit: 1 }],
      storage,
      new Reflector(),
    );
    await guard.onModuleInit();
    const response = { header() {}, setHeader() {}, removeHeader() {} };
    const context = {
      getType: () => 'http',
      getHandler: () => controller.prototype.check,
      getClass: () => controller,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
    return { run: () => guard.canActivate(context), storage };
  };

  // The request and response of a socket are not the HTTP ones it reads.
  it.each(['ws', 'rpc'])('leaves a %s context alone', async (type) => {
    const storage = new ThrottlerStorageService();
    const guard = new RateLimitGuard(
      [{ ttl: 60_000, limit: 1 }],
      storage,
      new Reflector(),
    );
    await guard.onModuleInit();
    const context = { getType: () => type } as unknown as ExecutionContext;
    for (let i = 0; i < 3; i++) {
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
    storage.onApplicationShutdown();
  });

  it('never limits the health check for a loopback peer', async () => {
    const { run, storage } = await limitOfOne(
      HealthController,
      fakeRequest('127.0.0.1'),
    );
    for (let i = 0; i < 3; i++) await expect(run()).resolves.toBe(true);
    storage.onApplicationShutdown();
  });

  it.each([
    ['the health check of another peer', HealthController, '172.18.0.1'],
    ['another route of a loopback peer', Other, '127.0.0.1'],
  ])('limits %s', async (_label, controller, address) => {
    const { run, storage } = await limitOfOne(
      controller,
      fakeRequest(address, '127.0.0.1'),
    );
    await expect(run()).resolves.toBe(true);
    await expect(run()).rejects.toThrow(ThrottlerException);
    storage.onApplicationShutdown();
  });
});
