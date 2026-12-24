import { jest } from '@jest/globals';
import { OsrmRoutingProvider, RoutingError } from './osrm-routing.provider.js';
import {
  endlessBody,
  hangingFetch,
  json,
  osrmFetch,
  point,
} from '../../test/helpers/routing.js';

const A = { lat: 38, lng: -122 };
const B = { lat: 38.5, lng: -121.5 };
const BASE = 'http://osrm.test:5000';

const failure = async (promise: Promise<unknown>) => {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof RoutingError)) throw new Error('No RoutingError');
  return error;
};

describe('OsrmRoutingProvider', () => {
  afterEach(() => jest.useRealTimers());

  it('asks the table service in longitude,latitude order', async () => {
    const fetch = jest.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(json({ code: 'Ok', durations: [[12.3, 40]] })),
    );
    const osrm = new OsrmRoutingProvider(BASE, fetch);
    await expect(osrm.durations([A], [B, A])).resolves.toEqual({
      seconds: [[13, 40]],
      estimated: false,
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(
      `${BASE}/table/v1/driving/-122.000000,38.000000;-121.500000,38.500000;` +
        '-122.000000,38.000000?annotations=duration&sources=0&destinations=1;2',
    );
    expect(init?.redirect).toBe('error');
    expect(init?.headers).toEqual({ 'User-Agent': 'fixwell-dispatch-api' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('asks the route service for the full GeoJSON geometry', async () => {
    const fetch = jest.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        json({
          code: 'Ok',
          routes: [
            {
              duration: 100.2,
              distance: 1234.5,
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-122, 38],
                  [-121.7, 38.1],
                  [-121.5, 38.5],
                ],
              },
            },
          ],
        }),
      ),
    );
    const osrm = new OsrmRoutingProvider(`${BASE}/osrm/`, fetch);
    await expect(osrm.route(A, B)).resolves.toEqual({
      durationSeconds: 101,
      distanceMeters: 1234.5,
      geometry: [A, { lat: 38.1, lng: -121.7 }, B],
      estimated: false,
    });
    expect(fetch.mock.calls[0]?.[0]).toBe(
      `${BASE}/osrm/route/v1/driving/-122.000000,38.000000;-121.500000,38.500000` +
        '?overview=full&geometries=geojson',
    );
  });

  it.each([
    ['a non-200', () => json({ code: 'Ok' }, 500), 'http'],
    ['another code', () => json({ code: 'NoRoute', secret: 'x' }), 'code'],
    ['no JSON', () => new Response('<html>secret</html>'), 'response'],
    ['not an object', () => json(null), 'response'],
    ['a wrong shape', () => json({ code: 'Ok' }), 'response'],
    ['no code', () => json({ durations: [[1]] }), 'response'],
    ['a 400 with a code', () => json({ code: 'NoRoute' }, 400), 'code'],
    ['a 400 without one', () => json({ message: 'x' }, 400), 'http'],
    ['a 500 with a code', () => json({ code: 'NoRoute' }, 500), 'http'],
    ['a 404 page', () => new Response('<html>', { status: 404 }), 'http'],
  ])('throws a typed error on %s', async (_label, respond, reason) => {
    const osrm = new OsrmRoutingProvider(BASE, () =>
      Promise.resolve(respond()),
    );
    for (const call of [osrm.durations([A], [B]), osrm.route(A, B)]) {
      const error = await failure(call);
      expect(error.reason).toBe(reason);
      expect(error.message).not.toMatch(/secret|osrm\.test/);
    }
  });

  it.each([
    ['a short row', [[]]],
    ['too few rows', []],
    ['a negative duration', [[-1]]],
    ['a text', [['1']]],
  ])('refuses a table with %s', async (_label, durations) => {
    const osrm = new OsrmRoutingProvider(BASE, () =>
      Promise.resolve(json({ code: 'Ok', durations })),
    );
    expect((await failure(osrm.durations([A], [B]))).reason).toBe('response');
  });

  it('keeps the good cells of a table with null ones', async () => {
    const osrm = new OsrmRoutingProvider(BASE, () =>
      Promise.resolve(json({ code: 'Ok', durations: [[null, 12.3]] })),
    );
    await expect(osrm.durations([A], [B, A])).resolves.toEqual({
      seconds: [[null, 13]],
      estimated: false,
    });
  });

  it.each([200, 400])(
    'stops reading a %i answer without end',
    async (status) => {
      const body = endlessBody();
      const osrm = new OsrmRoutingProvider(BASE, () =>
        Promise.resolve(new Response(body.stream, { status })),
      );
      const error = await failure(osrm.durations([A], [B]));
      expect(error.reason).toBe(status === 200 ? 'response' : 'http');
      expect(body.cancelled()).toBe(true);
      expect(body.pulled()).toBeLessThan(3 * 1024 * 1024);
    },
  );

  it('refuses a large body', async () => {
    const osrm = new OsrmRoutingProvider(BASE, () =>
      Promise.resolve(
        json({ code: 'Ok', durations: [[1]], pad: 'x'.repeat(2_100_000) }),
      ),
    );
    expect((await failure(osrm.durations([A], [B]))).reason).toBe('response');
  });

  it('refuses a declared length over the cap without reading', async () => {
    const body = endlessBody();
    const osrm = new OsrmRoutingProvider(BASE, () =>
      Promise.resolve(
        new Response(body.stream, {
          headers: { 'content-length': String(2 * 1024 * 1024 + 1) },
        }),
      ),
    );
    expect((await failure(osrm.route(A, B))).reason).toBe('response');
    // A stream fills its queue of one chunk on its own.
    expect(body.pulled()).toBeLessThanOrEqual(65_536);
    expect(body.cancelled()).toBe(true);
  });

  it('refuses a geometry outside the globe', async () => {
    const osrm = new OsrmRoutingProvider(BASE, () =>
      Promise.resolve(
        json({
          code: 'Ok',
          routes: [
            {
              duration: 1,
              distance: 1,
              geometry: { coordinates: [[0, 91]] },
            },
          ],
        }),
      ),
    );
    expect((await failure(osrm.route(A, B))).reason).toBe('response');
  });

  it('reports a network failure without the address', async () => {
    const osrm = new OsrmRoutingProvider(BASE, () =>
      Promise.reject(new TypeError(`cannot reach ${BASE}`)),
    );
    const error = await failure(osrm.route(A, B));
    expect(error.reason).toBe('network');
    expect(error.message).not.toContain('osrm.test');
  });

  it('gives up after 2 seconds', async () => {
    jest.useFakeTimers();
    const osrm = new OsrmRoutingProvider(BASE, hangingFetch());
    const result = failure(osrm.route(A, B));
    await jest.advanceTimersByTimeAsync(2000);
    expect((await result).reason).toBe('timeout');
  });

  it.each([
    { lat: 90.1, lng: 0 },
    { lat: -91, lng: 0 },
    { lat: 0, lng: 181 },
    { lat: NaN, lng: 0 },
    { lat: 0, lng: Infinity },
  ])('refuses %j before any call', async (bad) => {
    const fetch = jest.fn<typeof globalThis.fetch>();
    const osrm = new OsrmRoutingProvider(BASE, fetch);
    expect((await failure(osrm.route(A, bad))).reason).toBe('input');
    expect((await failure(osrm.durations([bad], [A]))).reason).toBe('input');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('splits 30 x 30 into tables of at most 25 x 25', async () => {
    const server = osrmFetch();
    const osrm = new OsrmRoutingProvider(BASE, server.fetch);
    const origins = Array.from({ length: 30 }, (_, i) => point(i));
    const destinations = Array.from({ length: 30 }, (_, i) => point(100 + i));
    const { seconds } = await osrm.durations(origins, destinations);
    expect(server.calls()).toBe(4);
    expect(server.sizes()).toEqual(
      expect.arrayContaining([
        [25, 25],
        [25, 5],
        [5, 25],
        [5, 5],
      ]),
    );
    // The stub answers with the longitudes of the pair, so order is checked.
    expect(seconds).toHaveLength(30);
    expect(seconds[29]?.[28]).toBe(29_128);
    expect(seconds[3]?.[27]).toBe(3_127);
  });

  it('has at most 4 calls in flight; the others wait their turn', async () => {
    jest.useFakeTimers();
    const server = osrmFetch(500);
    const osrm = new OsrmRoutingProvider(BASE, server.fetch);
    const all = Promise.all(
      Array.from({ length: 12 }, (_, i) => osrm.route(A, point(i))),
    );
    await jest.advanceTimersByTimeAsync(1500);
    await expect(all).resolves.toHaveLength(12);
    expect(server.calls()).toBe(12);
    expect(server.maxInFlight()).toBe(4);
  });

  it('starts the 2 seconds when the request is sent', async () => {
    jest.useFakeTimers();
    const server = osrmFetch(1200);
    const osrm = new OsrmRoutingProvider(BASE, server.fetch);
    const all = Promise.all(
      Array.from({ length: 8 }, (_, i) => osrm.route(A, point(i))),
    );
    await jest.advanceTimersByTimeAsync(2400);
    await expect(all).resolves.toHaveLength(8);
  });

  it('waits 5 seconds for a slot, and says it was the queue', async () => {
    jest.useFakeTimers();
    const fetch = jest.fn(hangingFetch());
    const osrm = new OsrmRoutingProvider(BASE, fetch);
    const all = Array.from({ length: 16 }, () => failure(osrm.route(A, B)));
    await jest.advanceTimersByTimeAsync(6000);
    const reasons = (await Promise.all(all)).map(({ reason }) => reason);
    // Three waves of four are sent, at 0, 2 and 4 seconds.
    expect(fetch).toHaveBeenCalledTimes(12);
    expect(reasons.filter((r) => r === 'timeout')).toHaveLength(12);
    expect(reasons.filter((r) => r === 'queue')).toHaveLength(4);
    // Every slot is free again.
    fetch.mockImplementation(() => Promise.resolve(json({ code: 'no' })));
    const after = Array.from({ length: 4 }, () => failure(osrm.route(A, B)));
    for (const error of await Promise.all(after)) {
      expect(error.reason).toBe('code');
    }
  });
});
