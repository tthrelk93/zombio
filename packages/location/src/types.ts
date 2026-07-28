import type { Platform } from '@zombio/contracts';

export type LocationSource = 'simulated' | 'device_gps';

export interface RawLocationSample {
  readonly playerId: string;
  readonly roundId: string;
  readonly platform: Platform;
  readonly source?: LocationSource;
  readonly capturedAt: Date;
  readonly receivedAt: Date;
  readonly sequence: number;
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
  readonly horizontalAccuracyMeters: number;
  readonly speedMetersPerSecond: number | null;
  readonly isBackground: boolean;
}

/**
 * The only production port allowed to persist precise samples. Implementations
 * must keep the data ephemeral and reject TTLs above the policy maximum.
 */
export interface TransientLocationStore {
  put(sample: RawLocationSample, ttlMs: number): Promise<void>;
  getCurrent(roundId: string, playerId: string): Promise<RawLocationSample | null>;
  getRecent(
    roundId: string,
    playerId: string,
    limit: number,
  ): Promise<readonly RawLocationSample[]>;
  deleteRound(roundId: string, playerId: string): Promise<void>;
  deletePlayer(playerId: string): Promise<void>;
}

export type ProximityDecisionReason =
  | 'within_threshold'
  | 'outside_threshold'
  | 'insufficient_samples'
  | 'misaligned_samples'
  | 'stale_sample'
  | 'clock_skew'
  | 'insufficient_accuracy'
  | 'non_monotonic_sequence'
  | 'implausible_movement';

export interface ProximityDecision {
  readonly verifiedWithinThreshold: boolean;
  readonly observedAt: Date;
  readonly expiresAt: Date;
  readonly source: LocationSource;
  readonly reason: ProximityDecisionReason;
}

export interface ProximityVerifier {
  verify(
    attacker: RawLocationSample | readonly RawLocationSample[],
    target: RawLocationSample | readonly RawLocationSample[],
    evaluatedAt?: Date,
  ): ProximityDecision;
}

export interface PrivacySafeProximityEvidence {
  readonly id: string;
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly verifiedWithinThreshold: boolean;
  readonly observedAt: Date;
  readonly expiresAt: Date;
  readonly source: LocationSource;
}

export interface LocationSampleReceipt {
  readonly accepted: true;
  readonly sequence: number;
  readonly transientExpiresAt: Date;
  readonly replayed: boolean;
}
