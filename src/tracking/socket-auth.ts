// What is decided about a socket from its handshake alone.

/**
 * The client address as Express's `request.ip` has it with `trust proxy` set to
 * `hops`, so that sockets and requests are counted against the same client.
 */
export function clientAddress(
  peer: string | undefined,
  forwardedFor: string | undefined,
  hops: number,
): string {
  // Nearest first: the peer, then the header from its end.
  const chain = [
    peer ?? 'unknown',
    ...(forwardedFor ?? '').split(/[ ,]+/).filter(Boolean).reverse(),
  ];
  return chain[Math.min(hops, chain.length - 1)] ?? 'unknown';
}

export interface OriginContext {
  host: string | undefined;
  /** Whether the connection itself is TLS. */
  encrypted: boolean;
  forwardedProto: string | undefined;
  /** Whether a reverse proxy in front is trusted. */
  trustProxy: boolean;
}

/**
 * A browser sends `Origin` and may open a socket from any page, which CORS does
 * not stop: only this server's own origin and the allow-list get through. A
 * request without the header is not from a browser.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  { host, encrypted, forwardedProto, trustProxy }: OriginContext,
  allowList: readonly string[],
): boolean {
  if (origin === undefined) return true;
  if (allowList.includes(origin)) return true;
  if (!host) return false;
  // The last entry is the one the proxy in front set.
  const forwarded = trustProxy
    ? forwardedProto?.split(',').at(-1)?.trim()
    : undefined;
  const scheme = forwarded || (encrypted ? 'https' : 'http');
  try {
    // Parsed so that a default port in Host does not matter.
    return new URL(`${scheme}://${host}`).origin === origin;
  } catch {
    return false;
  }
}
