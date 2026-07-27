import { greatCircleDistanceMeters } from './distance';
import { LOCATION_POLICY, LocationIngestionError } from './policy';
import type { LocationSampleReceipt, RawLocationSample, TransientLocationStore } from './types';

export interface LocationClock {
  now(): Date;
}

function validSample(sample: RawLocationSample): boolean {
  return (
    Number.isInteger(sample.sequence) &&
    sample.sequence >= 0 &&
    Number.isFinite(sample.latitudeDegrees) &&
    sample.latitudeDegrees >= -90 &&
    sample.latitudeDegrees <= 90 &&
    Number.isFinite(sample.longitudeDegrees) &&
    sample.longitudeDegrees >= -180 &&
    sample.longitudeDegrees <= 180 &&
    Number.isFinite(sample.horizontalAccuracyMeters) &&
    sample.horizontalAccuracyMeters > 0 &&
    (sample.speedMetersPerSecond === null ||
      (Number.isFinite(sample.speedMetersPerSecond) && sample.speedMetersPerSecond >= 0)) &&
    Number.isFinite(sample.capturedAt.getTime()) &&
    Number.isFinite(sample.receivedAt.getTime())
  );
}

function samplesMatch(first: RawLocationSample, second: RawLocationSample): boolean {
  return (
    first.playerId === second.playerId &&
    first.roundId === second.roundId &&
    first.platform === second.platform &&
    (first.source ?? 'device_gps') === (second.source ?? 'device_gps') &&
    first.capturedAt.getTime() === second.capturedAt.getTime() &&
    first.sequence === second.sequence &&
    first.latitudeDegrees === second.latitudeDegrees &&
    first.longitudeDegrees === second.longitudeDegrees &&
    first.horizontalAccuracyMeters === second.horizontalAccuracyMeters &&
    first.speedMetersPerSecond === second.speedMetersPerSecond &&
    first.isBackground === second.isBackground
  );
}

function movementIsPlausible(previous: RawLocationSample, sample: RawLocationSample): boolean {
  if (
    sample.speedMetersPerSecond !== null &&
    sample.speedMetersPerSecond > LOCATION_POLICY.maximumPlausibleSpeedMetersPerSecond
  ) {
    return false;
  }
  const elapsedSeconds = (sample.capturedAt.getTime() - previous.capturedAt.getTime()) / 1_000;
  if (elapsedSeconds <= 0) {
    return false;
  }
  return (
    greatCircleDistanceMeters(previous, sample) / elapsedSeconds <=
    LOCATION_POLICY.maximumPlausibleSpeedMetersPerSecond
  );
}

export class LocationIngestionService {
  constructor(
    private readonly store: TransientLocationStore,
    private readonly clock: LocationClock,
  ) {}

  async ingest(sample: RawLocationSample): Promise<LocationSampleReceipt> {
    const now = this.clock.now();
    if (!validSample(sample)) {
      throw new LocationIngestionError('invalid_sample');
    }
    if (
      Math.abs(now.getTime() - sample.capturedAt.getTime()) > LOCATION_POLICY.maximumClockSkewMs
    ) {
      throw new LocationIngestionError('clock_skew');
    }
    if (sample.horizontalAccuracyMeters > LOCATION_POLICY.maximumHorizontalAccuracyMeters) {
      throw new LocationIngestionError('insufficient_accuracy');
    }

    const previous = await this.store.getCurrent(sample.roundId, sample.playerId);
    if (previous !== null) {
      if (sample.sequence < previous.sequence) {
        throw new LocationIngestionError('non_monotonic_sequence');
      }
      if (sample.sequence === previous.sequence) {
        if (!samplesMatch(previous, sample)) {
          throw new LocationIngestionError('sequence_conflict');
        }
        return {
          accepted: true,
          sequence: sample.sequence,
          transientExpiresAt: new Date(
            previous.receivedAt.getTime() + LOCATION_POLICY.transientTtlMs,
          ),
          replayed: true,
        };
      }
      if (!movementIsPlausible(previous, sample)) {
        throw new LocationIngestionError('implausible_movement');
      }
    } else if (
      sample.speedMetersPerSecond !== null &&
      sample.speedMetersPerSecond > LOCATION_POLICY.maximumPlausibleSpeedMetersPerSecond
    ) {
      throw new LocationIngestionError('implausible_movement');
    }

    const accepted: RawLocationSample = { ...sample, receivedAt: now };
    await this.store.put(accepted, LOCATION_POLICY.transientTtlMs);
    return {
      accepted: true,
      sequence: accepted.sequence,
      transientExpiresAt: new Date(now.getTime() + LOCATION_POLICY.transientTtlMs),
      replayed: false,
    };
  }
}
