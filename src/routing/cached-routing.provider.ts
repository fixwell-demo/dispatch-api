import { Logger } from '@nestjs/common';
import { RoutingError } from './osrm-routing.provider.js';
import type {
  DurationMatrix,
  LatLng,
  RouteResult,
  RoutingProvider,
  RoutingSource,
} from './routing-provider.js';

const TTL_MS = 24 * 3_600_000;
/** How long an estimate that stands in for the server is kept. */
const FALLBACK_TTL_MS = 60_000;
const MAX_ENTRIES = 5000;
const FAILURES_TO_OPEN = 5;
const OPEN_MS = 60_000;
/** Lookups sent to the primary in one window, whoever asks. */
const CALLS_PER_WINDOW = 600;
const WINDOW_MS = 60_000;
/** Say nothing about the server: it was not asked, or could answer. */
const NOT_THE_SERVERS_FAULT = new Set(['input', 'code', 'queue']);

interface Cell {
  seconds: number;
  estimated: boolean;
}

/** The oldest entry goes first when it is full. */
class ExpiringCache<V> {
  private readonly entries = new Map<string, { value: V; expiresAt: number }>();

  constructor(private readonly now: () => number) {}

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (entry && this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry?.value;
  }

  set(key: string, value: V, ttlMs: number): void {
    // Deleted first: a Map keeps the place of a key it already has.
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + ttlMs });
    if (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
  }
}

/** 4 decimals, about 11 metres. */
const round = ({ lat, lng }: LatLng): LatLng => ({
  lat: Math.round(lat * 1e4) / 1e4,
  lng: Math.round(lng * 1e4) / 1e4,
});
const keyOf = ({ lat, lng }: LatLng) => `${lat},${lng}`;
const unique = (points: LatLng[]) =>
  new Map(points.map((point) => [keyOf(point), point]));

/** So that no caller can change what is cached. */
const copy = (route: RouteResult): RouteResult => ({
  ...route,
  geometry: route.geometry.map((point) => ({ ...point })),
});

/**
 * Caches the primary provider and always answers: when it fails, the fallback
 * does, marked as an estimate. After several failures in a row the primary is
 * left alone for a while.
 */
export class CachedRoutingProvider implements RoutingProvider {
  private readonly logger = new Logger(CachedRoutingProvider.name);
  private readonly cells: ExpiringCache<Cell>;
  private readonly routes: ExpiringCache<RouteResult>;
  /** Lookups under way, shared by everyone who asks meanwhile. */
  private readonly pendingCells = new Map<string, Promise<Cell>>();
  private readonly pendingRoutes = new Map<string, Promise<RouteResult>>();
  private failures = 0;
  private openUntil = 0;
  private windowStart = 0;
  private calls = 0;

  constructor(
    private readonly primary: RoutingSource,
    private readonly fallback: RoutingProvider,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.cells = new ExpiringCache(now);
    this.routes = new ExpiringCache(now);
  }

  async durations(
    origins: LatLng[],
    destinations: LatLng[],
  ): Promise<DurationMatrix> {
    const from = origins.map(round);
    const to = destinations.map(round);
    const found = this.lookUp(unique(from), unique(to));
    const rows = await Promise.all(
      from.map((origin) =>
        Promise.all(
          to.map((destination) => {
            const cell = found.get(`${keyOf(origin)}|${keyOf(destination)}`);
            // Only a place and itself has none.
            return cell ?? Promise.resolve({ seconds: 0, estimated: false });
          }),
        ),
      ),
    );
    return {
      seconds: rows.map((row) => row.map((cell) => cell.seconds)),
      estimated: rows.some((row) => row.some((cell) => cell.estimated)),
    };
  }

  async route(from: LatLng, to: LatLng): Promise<RouteResult> {
    const start = round(from);
    const end = round(to);
    if (keyOf(start) === keyOf(end)) {
      return {
        durationSeconds: 0,
        distanceMeters: 0,
        geometry: [start, end],
        estimated: false,
      };
    }
    const key = `${keyOf(start)}|${keyOf(end)}`;
    const cached = this.routes.get(key);
    if (cached) return copy(cached);
    let pending = this.pendingRoutes.get(key);
    if (!pending) {
      pending = this.loadRoute(key, start, end).finally(() =>
        this.pendingRoutes.delete(key),
      );
      this.pendingRoutes.set(key, pending);
    }
    return copy(await pending);
  }

  /**
   * Every pair of two different places, from the cache, from a lookup under
   * way, or from as few new tables as cover the missing ones.
   */
  private lookUp(
    origins: Map<string, LatLng>,
    destinations: Map<string, LatLng>,
  ): Map<string, Promise<Cell>> {
    const found = new Map<string, Promise<Cell>>();
    // Origins that miss the same destinations share a table.
    const tables = new Map<
      string,
      { from: [string, LatLng][]; to: [string, LatLng][] }
    >();
    for (const [originKey, origin] of origins) {
      const wanted: [string, LatLng][] = [];
      let missing = false;
      for (const [destinationKey, destination] of destinations) {
        const key = `${originKey}|${destinationKey}`;
        if (originKey !== destinationKey) {
          const known = this.cells.get(key) ?? this.pendingCells.get(key);
          if (known) {
            found.set(key, Promise.resolve(known));
            continue;
          }
          missing = true;
        }
        // The place itself rides along, so that a square matrix is one table.
        wanted.push([destinationKey, destination]);
      }
      if (!missing) continue;
      const signature = wanted.map(([key]) => key).join(';');
      const table = tables.get(signature) ?? { from: [], to: wanted };
      table.from.push([originKey, origin]);
      tables.set(signature, table);
    }

    for (const { from, to } of tables.values()) {
      const needed = to.filter(([key]) =>
        from.some(([originKey]) => originKey !== key),
      );
      const loaded = this.loadTable(from, needed);
      from.forEach(([originKey], i) => {
        needed.forEach(([destinationKey], j) => {
          if (originKey === destinationKey) return;
          const key = `${originKey}|${destinationKey}`;
          const cell = loaded
            .then((rows) => {
              const value = rows[i]?.[j];
              if (!value) throw new Error('A table with a cell missing');
              return value;
            })
            .finally(() => this.pendingCells.delete(key));
          this.pendingCells.set(key, cell);
          found.set(key, cell);
        });
      });
    }
    return found;
  }

  private async loadTable(
    from: [string, LatLng][],
    to: [string, LatLng][],
  ): Promise<Cell[][]> {
    const origins = from.map(([, point]) => point);
    const destinations = to.map(([, point]) => point);
    const { value, fellBack } = await this.ask((provider) =>
      provider.durations(origins, destinations),
    );
    // For the pairs there is no way between.
    const standIn = value.seconds.some((row) => row.includes(null))
      ? await this.fallback.durations(origins, destinations)
      : undefined;
    return value.seconds.map((row, i) =>
      row.map((answer, j) => {
        const seconds = answer ?? standIn?.seconds[i]?.[j] ?? 0;
        const stoodIn = fellBack || answer === null;
        const cell = { seconds, estimated: stoodIn || value.estimated };
        const originKey = from[i]?.[0];
        const destinationKey = to[j]?.[0];
        if (originKey !== destinationKey) {
          this.cells.set(
            `${originKey}|${destinationKey}`,
            cell,
            stoodIn ? FALLBACK_TTL_MS : TTL_MS,
          );
        }
        return cell;
      }),
    );
  }

  private async loadRoute(
    key: string,
    from: LatLng,
    to: LatLng,
  ): Promise<RouteResult> {
    const { value, fellBack } = await this.ask((provider) =>
      provider.route(from, to),
    );
    const route = fellBack ? { ...value, estimated: true } : value;
    this.routes.set(key, route, fellBack ? FALLBACK_TTL_MS : TTL_MS);
    return route;
  }

  private async ask<T>(
    call: (provider: RoutingSource) => Promise<T>,
  ): Promise<{ value: T; fellBack: boolean }> {
    if (this.now() >= this.openUntil && this.withinBudget()) {
      try {
        const value = await call(this.primary);
        this.failures = 0;
        return { value, fellBack: false };
      } catch (error) {
        this.failed(error);
      }
    }
    return { value: await call(this.fallback), fellBack: true };
  }

  private withinBudget(): boolean {
    const now = this.now();
    if (now - this.windowStart >= WINDOW_MS) {
      this.windowStart = now;
      this.calls = 0;
    }
    this.calls++;
    if (this.calls === CALLS_PER_WINDOW + 1) {
      this.logger.warn(
        `${CALLS_PER_WINDOW} routing calls in ${WINDOW_MS / 1000} s, using estimates for the rest of it`,
      );
    }
    return this.calls <= CALLS_PER_WINDOW;
  }

  // The count stays up while open, so one more failure afterwards reopens.
  private failed(error: unknown): void {
    if (
      error instanceof RoutingError &&
      NOT_THE_SERVERS_FAULT.has(error.reason)
    ) {
      return;
    }
    this.failures++;
    const now = this.now();
    if (this.failures < FAILURES_TO_OPEN || now < this.openUntil) return;
    this.openUntil = now + OPEN_MS;
    // Our own errors name a reason only; others could quote the address.
    const reason =
      error instanceof Error && error.name === 'RoutingError'
        ? error.message
        : 'unexpected error';
    this.logger.warn(
      `${reason}; ${this.failures} failures in a row, using estimates for ${OPEN_MS / 1000} s`,
    );
  }
}
