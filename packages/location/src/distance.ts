const EARTH_RADIUS_METERS = 6_371_008.8;

function degreesToRadians(value: number): number {
  return (value * Math.PI) / 180;
}

export function greatCircleDistanceMeters(
  first: { readonly latitudeDegrees: number; readonly longitudeDegrees: number },
  second: { readonly latitudeDegrees: number; readonly longitudeDegrees: number },
): number {
  const firstLatitude = degreesToRadians(first.latitudeDegrees);
  const secondLatitude = degreesToRadians(second.latitudeDegrees);
  const latitudeDelta = secondLatitude - firstLatitude;
  const longitudeDelta = degreesToRadians(second.longitudeDegrees - first.longitudeDegrees);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) * Math.cos(secondLatitude) * Math.sin(longitudeDelta / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

export function median(values: readonly number[]): number {
  if (values.length === 0) {
    throw new RangeError('Median requires at least one value');
  }
  const ordered = [...values].sort((first, second) => first - second);
  const middle = Math.floor(ordered.length / 2);
  const middleValue = ordered[middle];
  if (middleValue === undefined) {
    throw new RangeError('Median requires at least one value');
  }
  if (ordered.length % 2 === 1) {
    return middleValue;
  }
  const previousValue = ordered[middle - 1];
  if (previousValue === undefined) {
    throw new RangeError('Median requires at least one value');
  }
  return (previousValue + middleValue) / 2;
}
