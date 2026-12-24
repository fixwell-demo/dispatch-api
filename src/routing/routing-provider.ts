import type { LatLng } from '../simulator/geo.js';

export type { LatLng };

/** Injection token of the `RoutingProvider`. */
export const ROUTING_PROVIDER = Symbol('ROUTING_PROVIDER');

export interface RouteResult {
  durationSeconds: number;
  distanceMeters: number;
  geometry: LatLng[];
  /** An estimate, not the answer of a routing server. */
  estimated: boolean;
}

export interface DurationMatrix {
  /** `seconds[i][j]`: from origin `i` to destination `j`, in whole seconds. */
  seconds: number[][];
  /** True when any cell is an estimate. */
  estimated: boolean;
}

/** A provider that can say there is no way between two places. */
export interface RoutingSource {
  durations(
    origins: LatLng[],
    destinations: LatLng[],
  ): Promise<{ seconds: (number | null)[][]; estimated: boolean }>;
  route(from: LatLng, to: LatLng): Promise<RouteResult>;
}

/** One that always has a drive time. */
export interface RoutingProvider {
  durations(origins: LatLng[], destinations: LatLng[]): Promise<DurationMatrix>;
  route(from: LatLng, to: LatLng): Promise<RouteResult>;
}
