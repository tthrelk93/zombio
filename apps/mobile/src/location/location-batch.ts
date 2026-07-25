import type { LocationSample } from '../api';

export const LOCATION_BATCH_INTERVAL_MS = 10_000;
export const LOCATION_SAMPLES_PER_BATCH = 3;
export const LOCATION_SAMPLE_INTERVAL_MS = Math.floor(
  LOCATION_BATCH_INTERVAL_MS / LOCATION_SAMPLES_PER_BATCH,
);

export interface ReadyLocationBatch {
  readonly batch: readonly LocationSample[];
  readonly remaining: readonly LocationSample[];
}

export function takeReadyBatch(samples: readonly LocationSample[]): ReadyLocationBatch | null {
  const ordered = [...samples].sort((left, right) => left.sequence - right.sequence);
  if (ordered.length < LOCATION_SAMPLES_PER_BATCH) {
    return null;
  }

  return {
    batch: ordered.slice(0, LOCATION_SAMPLES_PER_BATCH),
    remaining: ordered.slice(LOCATION_SAMPLES_PER_BATCH),
  };
}
