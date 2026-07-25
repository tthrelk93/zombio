import type {
  ParticipantId,
  PreciseLocationSample,
  ProximityGrant,
  RoundId,
} from '@zombio/contracts';

export interface LocationIngress {
  acceptSample(input: {
    roundId: RoundId;
    participantId: ParticipantId;
    sample: PreciseLocationSample;
  }): Promise<{ acceptedAt: string; nextSampleNotBefore: string }>;
}

export interface ProximityService {
  currentThreats(input: {
    roundId: RoundId;
    participantId: ParticipantId;
  }): Promise<readonly ProximityGrant[]>;
}

export interface TransientLocationStore {
  put(input: {
    roundId: RoundId;
    participantId: ParticipantId;
    sample: PreciseLocationSample;
    ttlMs: number;
  }): Promise<void>;
  remove(roundId: RoundId, participantId: ParticipantId): Promise<void>;
}
