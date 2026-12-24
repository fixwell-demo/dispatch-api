import { FakeRoutingProvider } from './fake-routing.provider.js';

const A = { lat: 38, lng: -122 };
const B = { lat: 39, lng: -122 };

describe('FakeRoutingProvider', () => {
  const fake = new FakeRoutingProvider();

  it('drives 1.3 times the great circle at 40 km/h, rounded up', async () => {
    const result = await fake.route(A, B);
    // One degree of latitude is 111 194.9 m.
    expect(result.distanceMeters).toBeCloseTo(144_553.4, 0);
    expect(result.durationSeconds).toBe(13_010);
    expect(result.geometry).toEqual([A, B]);
    expect(result.estimated).toBe(true);
  });

  it('gives the full matrix, symmetric and zero on the spot', async () => {
    await expect(fake.durations([A, B], [A, B])).resolves.toEqual({
      seconds: [
        [0, 13_010],
        [13_010, 0],
      ],
      estimated: true,
    });
  });

  it('gives the same answer every time', async () => {
    await expect(fake.route(A, B)).resolves.toEqual(await fake.route(A, B));
  });
});
