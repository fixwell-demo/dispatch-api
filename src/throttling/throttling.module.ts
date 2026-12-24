import { type ExecutionContext, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { minutes, ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import type { Env } from '../config/env.js';
import {
  DEMO_TOKEN_LIMIT_KEY,
  DEMO_TOKENS,
  DEMO_TOKENS_PER_MINUTE,
} from './demo-token-limit.js';
import { EVENTS, EVENTS_LIMIT_KEY, EVENTS_PER_MINUTE } from './events-limit.js';
import { RateLimitGuard, WRITES } from './rate-limit.guard.js';
import { SLOTS, SLOTS_LIMIT_KEY, SLOTS_PER_MINUTE } from './slots-limit.js';

// By method, so that a new write route cannot be left out by mistake.
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const isRead = (context: ExecutionContext): boolean =>
  READ_METHODS.has(context.switchToHttp().getRequest<Request>().method);

/** Applies a limit to the routes marked for it only. */
const unmarked =
  (key: string) =>
  (context: ExecutionContext): boolean =>
    Reflect.getMetadata(key, context.getHandler()) !== true;

/**
 * Per client address, counted in memory: one budget for all requests, a smaller
 * one for writes, one for demo tokens, one for proposed slots and one for
 * inbound events. Import
 * before `AuthModule`: global guards run in the order of registration, and failed authentication has to be counted.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        // The default key is per route, which would give each its own budget.
        generateKey: (_context, client, limit) => `${limit}:${client}`,
        throttlers: [
          {
            name: 'default',
            ttl: minutes(1),
            limit: config.get('RATE_LIMIT_PER_MINUTE', { infer: true }),
          },
          {
            name: WRITES,
            ttl: minutes(1),
            limit: config.get('RATE_LIMIT_WRITES_PER_MINUTE', { infer: true }),
            skipIf: (context) =>
              isRead(context) || !unmarked(EVENTS_LIMIT_KEY)(context),
          },
          {
            name: DEMO_TOKENS,
            ttl: minutes(1),
            limit: DEMO_TOKENS_PER_MINUTE,
            skipIf: unmarked(DEMO_TOKEN_LIMIT_KEY),
          },
          {
            name: SLOTS,
            ttl: minutes(1),
            limit: SLOTS_PER_MINUTE,
            skipIf: unmarked(SLOTS_LIMIT_KEY),
          },
          {
            name: EVENTS,
            ttl: minutes(1),
            limit: EVENTS_PER_MINUTE,
            // Not while the route is off, where all it says is 404.
            skipIf: (context) =>
              unmarked(EVENTS_LIMIT_KEY)(context) ||
              !config.get('INBOUND_HMAC_SECRET', { infer: true }),
          },
        ],
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
})
export class ThrottlingModule {}
