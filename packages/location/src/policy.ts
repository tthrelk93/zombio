export const LOCATION_POLICY = {
  transientTtlMs: 5 * 60_000,
  requiredSamplePairs: 3,
  maximumPairSkewMs: 3_000,
  maximumClockSkewMs: 5_000,
  maximumBatchAgeMs: 15_000,
  maximumHorizontalAccuracyMeters: 9.144,
  proximityThresholdMeters: 9.144,
  proximityEvidenceTtlMs: 30_000,
  maximumPlausibleSpeedMetersPerSecond: 55,
  infectionAttemptIntervalMs: 10_000,
  firstLocationWarningMs: 60_000,
  finalLocationWarningMs: 4 * 60_000,
  locationForfeitMs: 5 * 60_000,
  nearbyAlertThrottleMs: 60_000,
} as const;

export type LocationIngestionRejection =
  | 'invalid_sample'
  | 'clock_skew'
  | 'insufficient_accuracy'
  | 'non_monotonic_sequence'
  | 'sequence_conflict'
  | 'implausible_movement';

export class LocationIngestionError extends Error {
  constructor(readonly code: LocationIngestionRejection) {
    super(`Location sample rejected: ${code}`);
    this.name = 'LocationIngestionError';
  }
}
