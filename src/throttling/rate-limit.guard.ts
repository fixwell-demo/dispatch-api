import { type ExecutionContext, Injectable } from '@nestjs/common';
import {
  ThrottlerException,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
} from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { DEMO_TOKENS } from './demo-token-limit.js';
import { EVENTS } from './events-limit.js';
import { isLoopbackPeer, LOOPBACK_EXEMPT_KEY } from './loopback.js';
import { SLOTS } from './slots-limit.js';

/** Name of the stricter limit on writes. */
export const WRITES = 'writes';

/** The library's guard with one 429 answer for every limit. */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    // A socket has no HTTP request or response; its gateway limits connections.
    if (context.getType() !== 'http') return true;
    return super.canActivate(context);
  }

  protected override async shouldSkip(
    context: ExecutionContext,
  ): Promise<boolean> {
    const exempt = this.reflector.getAllAndOverride<boolean | undefined>(
      LOOPBACK_EXEMPT_KEY,
      [context.getHandler(), context.getClass()],
    );
    return (
      exempt === true &&
      isLoopbackPeer(context.switchToHttp().getRequest<Request>())
    );
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    { timeToBlockExpire }: ThrottlerLimitDetail,
  ): Promise<void> {
    // The library adds the limit's name to the header of a named limit.
    const response = context.switchToHttp().getResponse<Response>();
    for (const name of [WRITES, DEMO_TOKENS, SLOTS, EVENTS]) {
      response.removeHeader(`Retry-After-${name}`);
    }
    response.setHeader('Retry-After', timeToBlockExpire);
    throw new ThrottlerException('Too Many Requests');
  }
}
