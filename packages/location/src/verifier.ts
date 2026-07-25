import { greatCircleDistanceMeters, median } from './distance';
import { LOCATION_POLICY } from './policy';
import type {
  LocationSource,
  ProximityDecision,
  ProximityDecisionReason,
  ProximityVerifier,
  RawLocationSample,
} from './types';

interface SamplePair {
  readonly attacker: RawLocationSample;
  readonly target: RawLocationSample;
}

function asSamples(value: RawLocationSample | readonly RawLocationSample[]): RawLocationSample[] {
  return Array.isArray(value) ? [...value] : [value as RawLocationSample];
}

function orderedRecent(samples: readonly RawLocationSample[]): RawLocationSample[] {
  return [...samples]
    .sort((first, second) => first.capturedAt.getTime() - second.capturedAt.getTime())
    .slice(-LOCATION_POLICY.requiredSamplePairs);
}

function hasMonotonicSequence(samples: readonly RawLocationSample[]): boolean {
  return samples.every(
    (sample, index) => index === 0 || sample.sequence > (samples[index - 1]?.sequence ?? -1),
  );
}

function hasPlausibleMovement(samples: readonly RawLocationSample[]): boolean {
  return samples.every((sample, index) => {
    if (
      sample.speedMetersPerSecond !== null &&
      sample.speedMetersPerSecond > LOCATION_POLICY.maximumPlausibleSpeedMetersPerSecond
    ) {
      return false;
    }
    const previous = samples[index - 1];
    if (previous === undefined) {
      return true;
    }
    const elapsedSeconds = (sample.capturedAt.getTime() - previous.capturedAt.getTime()) / 1_000;
    if (elapsedSeconds <= 0) {
      return false;
    }
    return (
      greatCircleDistanceMeters(previous, sample) / elapsedSeconds <=
      LOCATION_POLICY.maximumPlausibleSpeedMetersPerSecond
    );
  });
}

function alignSamples(
  attackerSamples: readonly RawLocationSample[],
  targetSamples: readonly RawLocationSample[],
): readonly SamplePair[] | null {
  const pairs: SamplePair[] = [];
  const usedTargets = new Set<number>();

  for (const attacker of attackerSamples) {
    let chosenIndex = -1;
    let chosenSkew = Number.POSITIVE_INFINITY;
    for (const [index, target] of targetSamples.entries()) {
      if (usedTargets.has(index)) {
        continue;
      }
      const skew = Math.abs(attacker.capturedAt.getTime() - target.capturedAt.getTime());
      if (skew < chosenSkew) {
        chosenIndex = index;
        chosenSkew = skew;
      }
    }
    if (chosenIndex < 0 || chosenSkew > LOCATION_POLICY.maximumPairSkewMs) {
      return null;
    }
    const target = targetSamples[chosenIndex];
    if (target === undefined) {
      return null;
    }
    usedTargets.add(chosenIndex);
    pairs.push({ attacker, target });
  }

  return pairs.sort(
    (first, second) => first.attacker.capturedAt.getTime() - second.attacker.capturedAt.getTime(),
  );
}

function sourceFor(samples: readonly RawLocationSample[]): LocationSource {
  const sources = new Set(samples.map((sample) => sample.source ?? 'device_gps'));
  return sources.size === 1 && sources.has('simulated') ? 'simulated' : 'device_gps';
}

function decision(
  verifiedWithinThreshold: boolean,
  reason: ProximityDecisionReason,
  samples: readonly RawLocationSample[],
  evaluatedAt: Date,
): ProximityDecision {
  const observedAtMs = Math.max(
    ...samples.map((sample) => sample.capturedAt.getTime()),
    evaluatedAt.getTime() - LOCATION_POLICY.maximumBatchAgeMs,
  );
  return {
    verifiedWithinThreshold,
    reason,
    observedAt: new Date(observedAtMs),
    expiresAt: new Date(observedAtMs + LOCATION_POLICY.proximityEvidenceTtlMs),
    source: sourceFor(samples),
  };
}

export class TimeAlignedProximityVerifier implements ProximityVerifier {
  verify(
    attackerInput: RawLocationSample | readonly RawLocationSample[],
    targetInput: RawLocationSample | readonly RawLocationSample[],
    evaluatedAt = new Date(),
  ): ProximityDecision {
    const attacker = orderedRecent(asSamples(attackerInput));
    const target = orderedRecent(asSamples(targetInput));
    const allSamples = [...attacker, ...target];

    if (
      attacker.length < LOCATION_POLICY.requiredSamplePairs ||
      target.length < LOCATION_POLICY.requiredSamplePairs
    ) {
      return decision(false, 'insufficient_samples', allSamples, evaluatedAt);
    }
    if (!hasMonotonicSequence(attacker) || !hasMonotonicSequence(target)) {
      return decision(false, 'non_monotonic_sequence', allSamples, evaluatedAt);
    }
    if (
      allSamples.some(
        (sample) =>
          Math.abs(sample.receivedAt.getTime() - sample.capturedAt.getTime()) >
          LOCATION_POLICY.maximumClockSkewMs,
      )
    ) {
      return decision(false, 'clock_skew', allSamples, evaluatedAt);
    }
    if (
      allSamples.some((sample) => {
        const age = evaluatedAt.getTime() - sample.receivedAt.getTime();
        return age < 0 || age > LOCATION_POLICY.maximumBatchAgeMs;
      })
    ) {
      return decision(false, 'stale_sample', allSamples, evaluatedAt);
    }
    if (
      allSamples.some(
        (sample) =>
          sample.horizontalAccuracyMeters > LOCATION_POLICY.maximumHorizontalAccuracyMeters,
      )
    ) {
      return decision(false, 'insufficient_accuracy', allSamples, evaluatedAt);
    }
    if (!hasPlausibleMovement(attacker) || !hasPlausibleMovement(target)) {
      return decision(false, 'implausible_movement', allSamples, evaluatedAt);
    }

    const pairs = alignSamples(attacker, target);
    if (pairs === null || pairs.length !== LOCATION_POLICY.requiredSamplePairs) {
      return decision(false, 'misaligned_samples', allSamples, evaluatedAt);
    }

    const medianDistance = median(
      pairs.map((pair) => greatCircleDistanceMeters(pair.attacker, pair.target)),
    );
    const verified = medianDistance <= LOCATION_POLICY.proximityThresholdMeters;
    return decision(
      verified,
      verified ? 'within_threshold' : 'outside_threshold',
      allSamples,
      evaluatedAt,
    );
  }
}
