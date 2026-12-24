import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export const LOOPBACK_EXEMPT_KEY = 'rateLimitLoopbackExempt';

/**
 * Not rate limited for a caller on the same host: a health check that shares a
 * budget would fail under a small limit and take the container down with it.
 */
export const ExemptOnLoopback = () => SetMetadata(LOOPBACK_EXEMPT_KEY, true);

/** By the TCP connection only: `ip` and the headers can be the sender's word. */
export const isLoopbackPeer = (request: Request): boolean =>
  LOOPBACK.has(request.socket.remoteAddress ?? '');
