import { Inject, Injectable } from '@nestjs/common';
import type { RoutePlanner } from '../simulator/route-planner.js';
import {
  type LatLng,
  ROUTING_PROVIDER,
  type RoutingProvider,
} from './routing-provider.js';

const same = (a: LatLng, b: LatLng) => a.lat === b.lat && a.lng === b.lng;

/** Drives the simulator along the routing provider's geometry. */
@Injectable()
export class ProviderRoutePlanner implements RoutePlanner {
  constructor(
    @Inject(ROUTING_PROVIDER) private readonly routing: RoutingProvider,
  ) {}

  async route(from: LatLng, to: LatLng): Promise<LatLng[]> {
    const { geometry } = await this.routing.route(from, to);
    // Two points are the provider's ends only, rounded or snapped to a road.
    if (geometry.length <= 2) return [from, to];
    // The exact ends are not those of the geometry either.
    return [from, ...geometry, to].filter((point, i, path) => {
      const previous = path[i - 1];
      return !previous || !same(previous, point);
    });
  }
}
