import { type ExecutionContext, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { minutes, ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import type { Env } from '../config/env.js';
import { RateLimitGuard, WRITES } from './rate-limit.guard.js';

// By method, so that a new write route cannot be left out by mistake.
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const isRead = (context: ExecutionContext): boolean =>
  READ_METHODS.has(context.switchToHttp().getRequest<Request>().method);

/**
 * Per client address, counted in memory: one budget for all requests and a
 * smaller one for writes. Import before `AuthModule`: global guards run in the
 * order of registration, and failed authentication has to be counted.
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
            skipIf: isRead,
          },
        ],
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
})
export class ThrottlingModule {}
