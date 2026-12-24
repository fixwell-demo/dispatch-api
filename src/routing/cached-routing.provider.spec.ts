import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { CachedRoutingProvider } from './cached-routing.provider.js';
import { FakeRoutingProvider } from './fake-routing.provider.js';
import {
  OsrmRoutingProvider,
  type RoutingFailure,
  RoutingError,
} from './osrm-routing.provider.js';
import type { LatLng, RoutingProvider } from './routing-provider.js';
import {
  hangingFetch,
  json,
  osrmFetch,
  point,
} from '../../test/helpers/routing.js';

const HOUR = 3_600_000;
const A = point(1);
const B = point(2);
const C = point(3);

describe('CachedRoutingProvider', () => {
  let time: number;
  let down: boolean;
  let warn: ReturnType<typeof jest.spyOn>;
  const fake = new FakeRoutingProvider();
  const durations = jest.fn<RoutingProvider['durations']>();
  const route = jest.fn<RoutingProvider['route']>();
  let cached: CachedRoutingProvider;

  beforeEach(() => {
    time = 0;
    down = false;
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    durations.mockReset().mockImplementation((origins, destinations) =>
      down
        ? Promise.reject(new Error('down'))
        : Promise.resolve({
            seconds: origins.map((o) =>
              destinations.map((d) => o.lng * 1000 + d.lng),
            ),
            estimated: false,
          }),
    );
    route.mockReset().mockImplementation((from, to) =>
      down
        ? Promise.reject(new Error('down'))
        : Promise.resolve({
            durationSeconds: 7,
            distanceMeters: 70,
            geometry: [from, to],
            estimated: false,
          }),
    );
    cached = new CachedRoutingProvider({ durations, route }, fake, () => time);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const asked = () =>
    durations.mock.calls.map(([o, d]) => [
      o.map((p) => p.lng),
      d.map((p) => p.lng),
    ]);

  it('asks once and answers from the cache', async () => {
    const first = await cached.route(A, B);
    await expect(cached.route(A, B)).resolves.toEqual(first);
    await cached.durations([A], [B]);
    await expect(cached.durations([A], [B])).resolves.toEqual({
      seconds: [[1002]],
      estimated: false,
    });
    expect(route).toHaveBeenCalledTimes(1);
    expect(durations).toHaveBeenCalledTimes(1);
  });

  it('keys on 4 decimals', async () => {
    await cached.route({ lat: 38.00001, lng: -122 }, B);
    await cached.route({ lat: 38.00004, lng: -122 }, B);
    expect(route).toHaveBeenCalledTimes(1);
    expect(route.mock.calls[0]?.[0]).toEqual({ lat: 38, lng: -122 });
  });

  it('does not let a caller change what is cached', async () => {
    const first = await cached.route(A, B);
    first.geometry.length = 0;
    expect((await cached.route(A, B)).geometry).toHaveLength(2);
  });

  it('needs no call from a place to itself', async () => {
    const near: LatLng = { lat: 0.00001, lng: 1 };
    await expect(cached.durations([A], [near])).resolves.toEqual({
      seconds: [[0]],
      estimated: false,
    });
    await expect(cached.route(A, near)).resolves.toMatchObject({
      durationSeconds: 0,
      distanceMeters: 0,
      geometry: [A, A],
    });
    expect(durations).not.toHaveBeenCalled();
    expect(route).not.toHaveBeenCalled();
  });

  it('asks only for the missing pairs', async () => {
    await cached.durations([A], [C]);
    await expect(cached.durations([A, B], [C])).resolves.toEqual({
      seconds: [[1003], [2003]],
      estimated: false,
    });
    await cached.durations([A], [B, C, A]);
    expect(asked()).toEqual([
      [[1], [3]],
      [[2], [3]],
      [[1], [2]],
    ]);
  });

  it('asks for a square matrix in one call', async () => {
    await expect(cached.durations([A, B, C], [A, B, C])).resolves.toEqual({
      seconds: [
        [0, 1002, 1003],
        [2001, 0, 2003],
        [3001, 3002, 0],
      ],
      estimated: false,
    });
    expect(asked()).toEqual([
      [
        [1, 2, 3],
        [1, 2, 3],
      ],
    ]);
  });

  it('answers empty lists without a call', async () => {
    await expect(cached.durations([], [A])).resolves.toEqual({
      seconds: [],
      estimated: false,
    });
    await expect(cached.durations([A], [])).resolves.toEqual({
      seconds: [[]],
      estimated: false,
    });
    expect(durations).not.toHaveBeenCalled();
  });

  it('forgets after 24 hours', async () => {
    jest.useFakeTimers();
    cached = new CachedRoutingProvider({ durations, route }, fake);
    await cached.route(A, B);
    await cached.durations([A], [B]);
    jest.advanceTimersByTime(24 * HOUR - 1);
    await cached.route(A, B);
    await cached.durations([A], [B]);
    expect(route.mock.calls.length + durations.mock.calls.length).toBe(2);
    jest.advanceTimersByTime(1);
    await cached.route(A, B);
    await cached.durations([A], [B]);
    expect(route.mock.calls.length + durations.mock.calls.length).toBe(4);
  });

  it('keeps 5000 entries and drops the oldest', async () => {
    const destinations = Array.from({ length: 5000 }, (_, i) => point(10 + i));
    await cached.durations([A], destinations);
    await cached.durations([A], [destinations[0] ?? A]);
    expect(durations).toHaveBeenCalledTimes(1);
    await cached.durations([A], [B]);
    await cached.durations([A], [destinations[1] ?? A]);
    expect(durations).toHaveBeenCalledTimes(2);
    await cached.durations([A], [destinations[0] ?? A]);
    expect(durations).toHaveBeenCalledTimes(3);
  });

  it('shares one call between identical lookups', async () => {
    const routes = await Promise.all(
      Array.from({ length: 20 }, () => cached.route(A, B)),
    );
    const tables = await Promise.all(
      Array.from({ length: 20 }, () => cached.durations([A, B], [C])),
    );
    expect(new Set(routes.map((r) => r.durationSeconds))).toEqual(new Set([7]));
    expect(tables[19]?.seconds).toEqual([[1003], [2003]]);
    expect(route).toHaveBeenCalledTimes(1);
    expect(durations).toHaveBeenCalledTimes(1);
  });

  it('falls back, marked as an estimate, and keeps that 60 s', async () => {
    down = true;
    const expected = await fake.route(A, B);
    await expect(cached.route(A, B)).resolves.toEqual(expected);
    await expect(cached.durations([A], [B])).resolves.toEqual(
      await fake.durations([A], [B]),
    );
    down = false;
    time = 59_999;
    expect((await cached.route(A, B)).estimated).toBe(true);
    expect((await cached.durations([A], [B])).estimated).toBe(true);
    time = 60_000;
    expect((await cached.route(A, B)).estimated).toBe(false);
    expect((await cached.durations([A], [B])).estimated).toBe(false);
  });

  it('is an estimate when any cell is one', async () => {
    down = true;
    await cached.durations([A], [C]);
    down = false;
    expect((await cached.durations([A, B], [C])).estimated).toBe(true);
    expect((await cached.durations([B], [C])).estimated).toBe(false);
  });

  it('stops asking for 60 s after 5 failures in a row', async () => {
    down = true;
    for (let i = 0; i < 4; i++) await cached.route(A, point(10 + i));
    expect(warn).not.toHaveBeenCalled();
    for (let i = 4; i < 20; i++) await cached.route(A, point(10 + i));
    await cached.durations([A], [B]);
    expect(route).toHaveBeenCalledTimes(5);
    expect(durations).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);

    // One failure is enough to open it again.
    time = 60_000;
    await cached.route(A, point(30));
    await cached.route(A, point(31));
    expect(route).toHaveBeenCalledTimes(6);
    expect(warn).toHaveBeenCalledTimes(2);

    down = false;
    time = 120_000;
    expect((await cached.route(A, point(32))).estimated).toBe(false);
    // Closed again: it takes 5 failures once more.
    down = true;
    for (let i = 0; i < 6; i++) await cached.route(A, point(40 + i));
    expect(route).toHaveBeenCalledTimes(12);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('counts only failures in a row', async () => {
    for (let i = 0; i < 12; i++) {
      down = i % 4 !== 3;
      await cached.route(A, point(10 + i));
    }
    expect(route).toHaveBeenCalledTimes(12);
    expect(warn).not.toHaveBeenCalled();
  });

  describe('in front of a server that does not answer', () => {
    const fetch = jest.fn(hangingFetch());

    beforeEach(() => {
      jest.useFakeTimers();
      fetch.mockClear();
      cached = new CachedRoutingProvider(
        new OsrmRoutingProvider('http://osrm.test', fetch),
        fake,
      );
    });

    it('answers within 3 seconds with an estimate', async () => {
      const done = jest.fn();
      void cached.route(A, B).then(done);
      void cached.durations([A], [B]).then(done);
      await jest.advanceTimersByTimeAsync(3000);
      expect(done).toHaveBeenCalledTimes(2);
      for (const [answer] of done.mock.calls) {
        expect(answer).toMatchObject({ estimated: true });
      }
    });

    it('does not let a burst multiply into calls', async () => {
      const same = Array.from({ length: 50 }, () => cached.route(A, B));
      const different = Array.from({ length: 50 }, (_, i) =>
        cached.route(A, point(10 + i)),
      );
      await jest.advanceTimersByTimeAsync(6000);
      await Promise.all([...same, ...different]);
      expect(fetch).toHaveBeenCalledTimes(12);
      await cached.route(A, point(100));
      expect(fetch).toHaveBeenCalledTimes(12);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).not.toContain('osrm.test');
    });
  });

  it.each<RoutingFailure>(['input', 'code', 'queue'])(
    'does not count a %s failure toward the breaker',
    async (reason) => {
      route.mockImplementation(() => Promise.reject(new RoutingError(reason)));
      for (let i = 0; i < 8; i++) {
        expect((await cached.route(A, point(10 + i))).estimated).toBe(true);
      }
      expect(route).toHaveBeenCalledTimes(8);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each<RoutingFailure>(['timeout', 'network', 'http', 'response'])(
    'counts a %s failure',
    async (reason) => {
      route.mockImplementation(() => Promise.reject(new RoutingError(reason)));
      for (let i = 0; i < 8; i++) await cached.route(A, point(10 + i));
      expect(route).toHaveBeenCalledTimes(5);
    },
  );

  it('stays on the server after five unroutable requests', async () => {
    const unroutable = point(9);
    const fetch: typeof globalThis.fetch = (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      return Promise.resolve(
        url.pathname.includes('9.000000')
          ? json({ code: 'NoRoute' }, 400)
          : json({ code: 'Ok', durations: [[1]] }),
      );
    };
    cached = new CachedRoutingProvider(
      new OsrmRoutingProvider('http://osrm.test', fetch),
      fake,
    );
    for (let i = 1; i <= 5; i++) {
      const found = await cached.durations([point(20 + i)], [unroutable]);
      expect(found.estimated).toBe(true);
    }
    await expect(cached.durations([A], [B])).resolves.toEqual({
      seconds: [[1]],
      estimated: false,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('answers a null cell from the fallback, for that cell only', async () => {
    const table = jest.fn(() =>
      Promise.resolve({ seconds: [[null, 5]], estimated: false }),
    );
    cached = new CachedRoutingProvider(
      { durations: table, route },
      fake,
      () => time,
    );
    const stand = (await fake.durations([A], [B])).seconds[0]?.[0];
    await expect(cached.durations([A], [B, C])).resolves.toEqual({
      seconds: [[stand, 5]],
      estimated: true,
    });
    await expect(cached.durations([A], [C])).resolves.toEqual({
      seconds: [[5]],
      estimated: false,
    });
    expect((await cached.durations([A], [B])).estimated).toBe(true);
    expect(table).toHaveBeenCalledTimes(1);
    // Kept briefly, like any estimate that stands in.
    time = 60_000;
    await cached.durations([A], [B]);
    await cached.durations([A], [C]);
    expect(table).toHaveBeenCalledTimes(2);
  });

  it('calls the server at most 600 times a minute', async () => {
    for (let i = 0; i < 600; i++) await cached.route(A, point(10 + i));
    expect(warn).not.toHaveBeenCalled();
    expect((await cached.route(A, point(700))).estimated).toBe(true);
    expect((await cached.durations([A], [B])).estimated).toBe(true);
    expect(route).toHaveBeenCalledTimes(600);
    expect(durations).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);

    time = 60_000;
    expect((await cached.route(A, point(701))).estimated).toBe(false);
    for (let i = 0; i < 600; i++) await cached.route(A, point(1000 + i));
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('passes a healthy server through', async () => {
    cached = new CachedRoutingProvider(
      new OsrmRoutingProvider('http://osrm.test', osrmFetch().fetch),
      fake,
    );
    await expect(cached.durations([A], [B])).resolves.toEqual({
      seconds: [[1002]],
      estimated: false,
    });
  });
});
