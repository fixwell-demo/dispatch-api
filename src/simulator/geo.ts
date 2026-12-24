export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_M = 6_371_000;
/** Float sums can fall a hair short of the end of a path. */
const ARRIVAL_TOLERANCE_M = 0.01;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great circle distance (haversine). */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) *
      Math.cos(radians(b.lat)) *
      Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

export function pathLength(path: readonly LatLng[]): number {
  return path
    .slice(1)
    .reduce(
      (sum, point, i) => sum + distanceMeters(path[i] ?? point, point),
      0,
    );
}

/**
 * `meters` further along the path than `offsetMeters`. Points between two of the
 * path are interpolated linearly, which is close enough over street distances.
 */
export function moveAlong(
  path: readonly LatLng[],
  offsetMeters: number,
  meters: number,
): { position: LatLng; offsetMeters: number; arrived: boolean } {
  const length = pathLength(path);
  const target = offsetMeters + meters;
  const end = path[path.length - 1];
  if (!end) throw new Error('A path needs at least one point');
  if (target >= length - ARRIVAL_TOLERANCE_M) {
    return { position: end, offsetMeters: length, arrived: true };
  }
  let walked = 0;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1] ?? end;
    const to = path[i] ?? end;
    const segment = distanceMeters(from, to);
    if (walked + segment > target) {
      const part = (target - walked) / segment;
      return {
        position: {
          lat: from.lat + (to.lat - from.lat) * part,
          lng: from.lng + (to.lng - from.lng) * part,
        },
        offsetMeters: target,
        arrived: false,
      };
    }
    walked += segment;
  }
  return { position: end, offsetMeters: length, arrived: true };
}

/** 5 decimals, about a metre: what is stored and published. */
export function roundPosition({ lat, lng }: LatLng): LatLng {
  const round = (value: number) => Math.round(value * 1e5) / 1e5;
  return { lat: round(lat), lng: round(lng) };
}
