import { jest } from '@jest/globals';
import { ProviderRoutePlanner } from './provider-route-planner.js';
import type { LatLng, RoutingProvider } from './routing-provider.js';

const FROM = { lat: 1, lng: 1 };
const TO = { lat: 2, lng: 2 };

describe('ProviderRoutePlanner', () => {
  const plan = (geometry: LatLng[]) =>
    new ProviderRoutePlanner({
      durations: jest.fn<RoutingProvider['durations']>(),
      route: () =>
        Promise.resolve({
          durationSeconds: 1,
          distanceMeters: 1,
          geometry,
          estimated: false,
        }),
    }).route(FROM, TO);

  it('follows the geometry from the start to the destination', async () => {
    const road = [
      { lat: 1.1, lng: 1 },
      { lat: 1.5, lng: 1.2 },
      { lat: 1.9, lng: 2 },
    ];
    await expect(plan(road)).resolves.toEqual([FROM, ...road, TO]);
    await expect(plan([FROM, ...road, TO])).resolves.toEqual([
      FROM,
      ...road,
      TO,
    ]);
  });

  it('goes straight when there are only end points', async () => {
    await expect(plan([{ lat: 1.0001, lng: 1 }, TO])).resolves.toEqual([
      FROM,
      TO,
    ]);
    await expect(plan([])).resolves.toEqual([FROM, TO]);
  });
});
