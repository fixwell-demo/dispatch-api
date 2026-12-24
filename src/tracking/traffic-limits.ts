import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { normalizeIp } from '@nestjs/throttler';
import type { IncomingHttpHeaders } from 'node:http';
import type { Env } from '../config/env.js';
import { ConnectionLimiter } from './connection-limiter.js';
import { RateWindow } from './rate-window.js';
import { clientAddress } from './socket-auth.js';

/**
 * Connections an address may hold beyond its sockets: room for the one that is
 * to be told `Too many connections`, and for those on their way out.
 */
export const SESSION_MARGIN = 5;
/** New connections, and joins, per address and `ATTEMPT_WINDOW_MS`. */
export const ATTEMPTS_PER_WINDOW = 30;
export const ATTEMPT_WINDOW_MS = 10_000;

/** What may be used of the socket server, mostly per address. In memory. */
@Injectable()
export class TrafficLimits {
  /** Sockets on `/tracking`. */
  readonly sockets: ConnectionLimiter;
  /** Engine.IO connections, whether or not they join anything. */
  readonly sessions: ConnectionLimiter;
  /** Upgraded TCP connections: one for each session that upgrades. */
  readonly upgrades: ConnectionLimiter;
  /** Engine.IO connections of all addresses together. */
  readonly maxConnections: number;
  readonly sessionAttempts = new RateWindow(
    ATTEMPTS_PER_WINDOW,
    ATTEMPT_WINDOW_MS,
  );
  readonly joinAttempts = new RateWindow(
    ATTEMPTS_PER_WINDOW,
    ATTEMPT_WINDOW_MS,
  );
  private readonly proxyHops: number;

  constructor(config: ConfigService<Env, true>) {
    const max = config.get('WS_MAX_CONNECTIONS_PER_IP', { infer: true });
    this.sockets = new ConnectionLimiter(max);
    this.sessions = new ConnectionLimiter(max + SESSION_MARGIN);
    this.upgrades = new ConnectionLimiter(max + SESSION_MARGIN);
    this.maxConnections = config.get('WS_MAX_CONNECTIONS', { infer: true });
    this.proxyHops = config.get('TRUST_PROXY_HOPS', { infer: true });
  }

  /**
   * The address a connection counts against, an IPv6 one by its /64 network:
   * the same key the HTTP rate limits use.
   */
  address(peer: string | undefined, headers: IncomingHttpHeaders): string {
    return normalizeIp(
      clientAddress(
        peer,
        headers['x-forwarded-for']?.toString(),
        this.proxyHops,
      ),
    );
  }
}
