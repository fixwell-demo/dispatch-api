import { distanceMeters, moveAlong, pathLength, roundPosition } from './geo.js';

// One degree of latitude on a sphere of 6371 km is about 111195 m.
const KM = 1000 / 111_195;
const a = { lat: 38, lng: -122 };
const b = { lat: 38 + KM, lng: -122 };
const c = { lat: 38 + 2 * KM, lng: -122 };

describe('distanceMeters', () => {
  it('measures great circle distance', () => {
    expect(distanceMeters(a, b)).toBeCloseTo(1000, 0);
    expect(distanceMeters(a, a)).toBe(0);
    // A degree of longitude is shorter away from the equator.
    expect(distanceMeters(a, { lat: 38, lng: -121 })).toBeCloseTo(87_622, -2);
  });
});

describe('moveAlong', () => {
  const path = [a, b, c];

  it('interpolates, across the points of the path', () => {
    const first = moveAlong(path, 0, 500);
    expect(first.arrived).toBe(false);
    expect(first.offsetMeters).toBe(500);
    expect(first.position.lat).toBeCloseTo(38 + KM / 2, 7);
    const second = moveAlong(path, first.offsetMeters, 1000);
    expect(second.position.lat).toBeCloseTo(38 + 1.5 * KM, 7);
    expect(second.position.lng).toBe(-122);
  });

  it('arrives exactly at the end, also when it overshoots', () => {
    for (const meters of [pathLength(path), 1e9]) {
      const end = moveAlong(path, 0, meters);
      expect(end).toEqual({
        position: c,
        offsetMeters: pathLength(path),
        arrived: true,
      });
    }
  });

  it('has arrived on a path with no length', () => {
    expect(moveAlong([a, a], 0, 0)).toMatchObject({
      position: a,
      arrived: true,
    });
  });
});

it('rounds to 5 decimals', () => {
  expect(roundPosition({ lat: 38.123456789, lng: -122.000004 })).toEqual({
    lat: 38.12346,
    lng: -122,
  });
});
