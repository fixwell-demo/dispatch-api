import { Injectable } from '@nestjs/common';
import type { LatLng } from './geo.js';

/** Injection token of the `RoutePlanner` the simulator drives along. */
export const ROUTE_PLANNER = Symbol('ROUTE_PLANNER');

export interface RoutePlanner {
  /**
   * The points to pass, `from` first and `to` last. An implementation that calls
   * out must time out by itself: the simulator waits for the answer.
   */
  route(from: LatLng, to: LatLng): Promise<LatLng[]>;
}

/** As the crow flies. */
@Injectable()
export class StraightLineRoutePlanner implements RoutePlanner {
  route(from: LatLng, to: LatLng): Promise<LatLng[]> {
    return Promise.resolve([from, to]);
  }
}
