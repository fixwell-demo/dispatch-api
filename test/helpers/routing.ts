// Stand-ins for the routing server, for the specs.
import type { LatLng } from '../../src/routing/routing-provider.js';

export const point = (i: number): LatLng => ({ lat: 0, lng: i });

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

/** Never answers; gives up only when the caller does. */
export const hangingFetch = (): typeof fetch => (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  });

/**
 * Answers both services. A table cell is origin longitude * 1000 + destination
 * longitude, so that a mixed-up order shows.
 */
export function osrmFetch(delayMs = 0) {
  let calls = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const sizes: [number, number][] = [];
  const respond = (url: URL): Response => {
    const coordinates = url.pathname
      .slice(url.pathname.lastIndexOf('/') + 1)
      .split(';')
      .map((pair) => pair.split(',').map(Number));
    if (url.pathname.startsWith('/route/')) {
      return json({
        code: 'Ok',
        routes: [{ duration: 60, distance: 500, geometry: { coordinates } }],
      });
    }
    const indices = (name: string) =>
      (url.searchParams.get(name) ?? '').split(';').map(Number);
    const sources = indices('sources');
    const destinations = indices('destinations');
    sizes.push([sources.length, destinations.length]);
    return json({
      code: 'Ok',
      durations: sources.map((s) =>
        destinations.map(
          (d) => (coordinates[s]?.[0] ?? 0) * 1000 + (coordinates[d]?.[0] ?? 0),
        ),
      ),
    });
  };
  const fetchStub: typeof fetch = async (input) => {
    calls++;
    maxInFlight = Math.max(maxInFlight, ++inFlight);
    if (delayMs) await new Promise((done) => setTimeout(done, delayMs));
    inFlight--;
    return respond(new URL(input instanceof Request ? input.url : input));
  };
  return {
    fetch: fetchStub,
    calls: () => calls,
    maxInFlight: () => maxInFlight,
    sizes: () => sizes,
  };
}

/** A body of 64 kB chunks without end; counts what was taken from it. */
export function endlessBody() {
  let pulled = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 65_536;
      controller.enqueue(new Uint8Array(65_536).fill(32));
    },
    cancel() {
      cancelled = true;
    },
  });
  return { stream, pulled: () => pulled, cancelled: () => cancelled };
}
