// OSRM HTTP API: https://project-osrm.org/docs/v5.24.0/api/
import type { LatLng, RouteResult, RoutingSource } from './routing-provider.js';

/** From when the request is sent. */
const TIMEOUT_MS = 2000;
/** How long a request waits for its turn. */
const QUEUE_TIMEOUT_MS = 5000;
const MAX_IN_FLIGHT = 4;
/** Of an answer, unpacked: far above what a full table or a route takes. */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** Origins, and destinations, of one table request. */
const TABLE_SIDE = 25;
const USER_AGENT = 'fixwell-dispatch-api';

export type RoutingFailure =
  'input' | 'queue' | 'timeout' | 'network' | 'http' | 'code' | 'response';

/** Carries no address and nothing the server sent. */
export class RoutingError extends Error {
  override readonly name = 'RoutingError';

  constructor(readonly reason: RoutingFailure) {
    super(`Routing request failed: ${reason}`);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isPosition = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180;

/** `lng,lat;lng,lat`, the order OSRM takes. Six decimals: never exponents. */
function coordinates(points: LatLng[]): string {
  return points
    .map(({ lat, lng }) => {
      if (!isPosition(lat, lng)) throw new RoutingError('input');
      return `${lng.toFixed(6)},${lat.toFixed(6)}`;
    })
    .join(';');
}

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );
}

/** Parsed, and given up on as soon as it grows past the cap. */
async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  const tooLarge = () => {
    // Hangs up; not waited for, so that no server can hold this up.
    reader?.cancel().catch(() => undefined);
    return new RoutingError('response');
  };
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    throw tooLarge();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw tooLarge();
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function readTable(
  body: unknown,
  rows: number,
  columns: number,
): (number | null)[][] {
  const durations = isRecord(body) ? body['durations'] : undefined;
  if (!Array.isArray(durations) || durations.length !== rows) {
    throw new RoutingError('response');
  }
  return durations.map((row: unknown) => {
    if (!Array.isArray(row) || row.length !== columns) {
      throw new RoutingError('response');
    }
    return row.map((seconds: unknown) => {
      // There is no way there.
      if (seconds === null) return null;
      if (!isAmount(seconds)) throw new RoutingError('response');
      return Math.ceil(seconds);
    });
  });
}

function readRoute(body: unknown): RouteResult {
  const routes = isRecord(body) ? body['routes'] : undefined;
  const route: unknown = Array.isArray(routes) ? routes[0] : undefined;
  if (!isRecord(route)) throw new RoutingError('response');
  const { duration, distance, geometry } = route;
  const line = isRecord(geometry) ? geometry['coordinates'] : undefined;
  if (
    !isAmount(duration) ||
    !isAmount(distance) ||
    !Array.isArray(line) ||
    line.length < 2
  ) {
    throw new RoutingError('response');
  }
  return {
    durationSeconds: Math.ceil(duration),
    distanceMeters: distance,
    geometry: line.map((pair: unknown) => {
      const [lng, lat]: unknown[] = Array.isArray(pair) ? pair : [];
      if (!isPosition(lat, lng)) throw new RoutingError('response');
      return { lat: lat as number, lng: lng as number };
    }),
    estimated: false,
  };
}

/** A server with the OSRM HTTP API. Sends it coordinates and nothing else. */
export class OsrmRoutingProvider implements RoutingSource {
  private readonly baseUrl: string;
  private inFlight = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async durations(origins: LatLng[], destinations: LatLng[]) {
    // All checked before the first request.
    coordinates([...origins, ...destinations]);
    const columns = chunks(destinations, TABLE_SIDE);
    // Side by side, so that a large matrix takes no longer than one table.
    const bands = await Promise.all(
      chunks(origins, TABLE_SIDE).map(async (from) => {
        const tiles = await Promise.all(
          columns.map((to) => this.table(from, to)),
        );
        return from.map((_, row) => tiles.flatMap((tile) => tile[row] ?? []));
      }),
    );
    return { seconds: bands.flat(), estimated: false };
  }

  async route(from: LatLng, to: LatLng): Promise<RouteResult> {
    const body = await this.request(
      `/route/v1/driving/${coordinates([from, to])}` +
        '?overview=full&geometries=geojson',
    );
    return readRoute(body);
  }

  private async table(from: LatLng[], to: LatLng[]) {
    const indices = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => start + i).join(';');
    const body = await this.request(
      `/table/v1/driving/${coordinates([...from, ...to])}` +
        `?annotations=duration&sources=${indices(0, from.length)}` +
        `&destinations=${indices(from.length, to.length)}`,
    );
    return readTable(body, from.length, to.length);
  }

  /** The body of an `Ok` answer. */
  private async request(path: string): Promise<unknown> {
    await this.acquire();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      return await this.send(path, controller.signal);
    } finally {
      clearTimeout(timer);
      this.release();
    }
  }

  private async send(path: string, signal: AbortSignal): Promise<unknown> {
    const failed = (reason: RoutingFailure) =>
      new RoutingError(signal.aborted ? 'timeout' : reason);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        signal,
        // The configured server only.
        redirect: 'error',
        headers: { 'User-Agent': USER_AGENT },
      });
    } catch {
      throw failed('network');
    }
    const { status } = response;
    // OSRM says why it cannot answer with a 400 and a code.
    if (status !== 200 && (status < 400 || status >= 500)) {
      // Frees the connection; the body is of no interest.
      await response.body?.cancel().catch(() => undefined);
      throw failed('http');
    }
    let body: unknown;
    try {
      body = await readJson(response);
    } catch {
      throw failed(status === 200 ? 'response' : 'http');
    }
    const code = isRecord(body) ? body['code'] : undefined;
    if (typeof code !== 'string') {
      throw failed(status === 200 ? 'response' : 'http');
    }
    if (status !== 200 || code !== 'Ok') throw failed('code');
    return body;
  }

  private acquire(): Promise<void> {
    if (this.inFlight < MAX_IN_FLIGHT) {
      this.inFlight++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const grant = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(grant), 1);
        reject(new RoutingError('queue'));
      }, QUEUE_TIMEOUT_MS);
      this.waiting.push(grant);
    });
  }

  /** The slot goes to the next in line, if there is one. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.inFlight--;
  }
}
