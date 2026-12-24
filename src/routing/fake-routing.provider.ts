import { distanceMeters } from '../simulator/geo.js';
import type {
  DurationMatrix,
  LatLng,
  RouteResult,
  RoutingProvider,
} from './routing-provider.js';

/** Streets are longer than the crow flies. */
const DETOUR = 1.3;
const SPEED_KMH = 40;

function estimate(from: LatLng, to: LatLng) {
  const meters = distanceMeters(from, to) * DETOUR;
  return {
    distanceMeters: meters,
    durationSeconds: Math.ceil((meters * 3.6) / SPEED_KMH),
  };
}

/** A deterministic estimate, with no routing server. */
export class FakeRoutingProvider implements RoutingProvider {
  durations(
    origins: LatLng[],
    destinations: LatLng[],
  ): Promise<DurationMatrix> {
    return Promise.resolve({
      seconds: origins.map((from) =>
        destinations.map((to) => estimate(from, to).durationSeconds),
      ),
      estimated: true,
    });
  }

  route(from: LatLng, to: LatLng): Promise<RouteResult> {
    return Promise.resolve({
      ...estimate(from, to),
      geometry: [from, to],
      estimated: true,
    });
  }
}
