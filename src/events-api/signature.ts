import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

/** How far a timestamp may be from the receiver's clock. */
export const MAX_SKEW_SECONDS = 300;

export const EVENT_HEADERS = {
  event: 'x-fixwell-event',
  delivery: 'x-fixwell-delivery',
  timestamp: 'x-fixwell-timestamp',
  signature: 'x-fixwell-signature',
} as const;

const TIMESTAMP = /^\d{1,12}$/;
const SIGNATURE = /^sha256=[0-9a-f]{64}$/;

/** The signature of `"<timestamp>.<raw body>"`; the timestamp is in seconds. */
export function sign(
  secret: string,
  timestamp: string,
  rawBody: Buffer,
): string {
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex');
  return `sha256=${digest}`;
}

/** `now` is in milliseconds. `stale` is a good signature, too far from it. */
export function verify(
  secret: string,
  headers: IncomingHttpHeaders,
  rawBody: Buffer,
  now: number,
): 'ok' | 'bad' | 'stale' {
  // A repeated header arrives joined, so matches neither pattern.
  const timestamp = headers[EVENT_HEADERS.timestamp];
  const given = headers[EVENT_HEADERS.signature];
  if (
    typeof timestamp !== 'string' ||
    typeof given !== 'string' ||
    !TIMESTAMP.test(timestamp) ||
    !SIGNATURE.test(given)
  ) {
    return 'bad';
  }
  // Equal lengths, as `timingSafeEqual` needs: the pattern fixes `given`'s.
  const expected = sign(secret, timestamp, rawBody);
  if (!timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return 'bad';
  const skew = Math.abs(Math.floor(now / 1000) - Number(timestamp));
  return skew > MAX_SKEW_SECONDS ? 'stale' : 'ok';
}
