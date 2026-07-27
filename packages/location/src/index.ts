import type { Platform } from '@zombio/contracts';

export interface RawLocationSample {
  readonly playerId: string;
  readonly roundId: string;
  readonly platform: Platform;
  readonly capturedAt: Date;
  readonly receivedAt: Date;
  readonly sequence: number;
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
  readonly horizontalAccuracyMeters: number;
  readonly speedMetersPerSecond: number | null;
  readonly isBackground: boolean;
}

export interface TransientLocationStore {
  put(sample: RawLocationSample, ttlMs: number): Promise<void>;
  getCurrent(roundId: string, playerId: string): Promise<RawLocationSample | null>;
  deletePlayer(playerId: string): Promise<void>;
}

export interface ProximityDecision {
  readonly verifiedWithinThreshold: boolean;
  readonly observedAt: Date;
  readonly expiresAt: Date;
  readonly source: 'simulated' | 'device_gps';
  readonly reason:
    | 'within_threshold'
    | 'outside_threshold'
    | 'stale_sample'
    | 'insufficient_accuracy'
    | 'implausible_movement';
}

export interface ProximityVerifier {
  verify(attacker: RawLocationSample, target: RawLocationSample): ProximityDecision;
}

export interface PrivacySafeProximityEvidence {
  readonly id: string;
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly verifiedWithinThreshold: boolean;
  readonly observedAt: Date;
  readonly expiresAt: Date;
  readonly source: 'simulated' | 'device_gps';
}
