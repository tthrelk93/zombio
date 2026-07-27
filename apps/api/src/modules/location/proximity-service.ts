import { createHash, randomBytes, randomUUID } from 'node:crypto';

import {
  LOCATION_POLICY,
  type LocationClock,
  type LocationSource,
  type ProximityVerifier,
  type TransientLocationStore,
} from '@zombio/location';

export interface ProximityParticipants {
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly attackerPlayerId: string;
  readonly targetParticipantId: string;
  readonly targetPlayerId: string;
}

export interface StoredProximityCapability {
  readonly evidenceId: string;
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly opaqueTokenHash: Uint8Array;
  readonly source: LocationSource;
  readonly observedAt: Date;
  readonly expiresAt: Date;
}

export interface ConsumedProximityCapability {
  readonly evidenceId: string;
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly replayed: boolean;
}

export type ProximityCapabilityConsumption =
  ConsumedProximityCapability | { readonly rateLimited: true };

export interface ProximityEvidencePort {
  recordCapability(capability: StoredProximityCapability): Promise<void>;
  consumeCapability(input: {
    readonly opaqueTokenHash: Uint8Array;
    readonly attackerParticipantId: string;
    readonly idempotencyKey: string;
    readonly consumedAt: Date;
    readonly lastNewAttemptAt: Date | null;
    readonly minimumIntervalMs: number;
  }): Promise<ProximityCapabilityConsumption | null>;
}

export interface NearbyAlertThrottlePort {
  claim(scope: string, ttlMs: number): Promise<boolean>;
}

export interface NearbyAlertSink {
  emit(input: {
    readonly recipientParticipantId: string;
    readonly roundId: string;
    readonly observedAt: Date;
    readonly expiresAt: Date;
  }): Promise<void>;
}

export interface ProximityCapabilityResponse {
  readonly proximityToken: string | null;
  readonly expiresAt: string;
}

export interface InfectionAttemptAuthorization {
  readonly proximityEvidenceId: string;
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly idempotencyKey: string;
}

export class ProximityAuthorizationError extends Error {
  constructor(readonly code: 'RATE_LIMITED' | 'TARGET_NOT_NEARBY') {
    super(
      code === 'RATE_LIMITED' ? 'Action is temporarily rate limited' : 'Proximity is not verified',
    );
    this.name = 'ProximityAuthorizationError';
  }
}

function tokenHash(token: string): Uint8Array {
  return createHash('sha256').update(token, 'utf8').digest();
}

export class ProximityApplicationService {
  constructor(
    private readonly locations: TransientLocationStore,
    private readonly verifier: ProximityVerifier,
    private readonly evidence: ProximityEvidencePort,
    private readonly throttle: NearbyAlertThrottlePort,
    private readonly alerts: NearbyAlertSink,
    private readonly clock: LocationClock,
  ) {}

  async issueCapability(participants: ProximityParticipants): Promise<ProximityCapabilityResponse> {
    const [attacker, target] = await Promise.all([
      this.locations.getRecent(
        participants.roundId,
        participants.attackerPlayerId,
        LOCATION_POLICY.requiredSamplePairs,
      ),
      this.locations.getRecent(
        participants.roundId,
        participants.targetPlayerId,
        LOCATION_POLICY.requiredSamplePairs,
      ),
    ]);
    const proximity = this.verifier.verify(attacker, target, this.clock.now());
    if (!proximity.verifiedWithinThreshold) {
      return { proximityToken: null, expiresAt: proximity.expiresAt.toISOString() };
    }

    const token = randomBytes(32).toString('base64url');
    await this.evidence.recordCapability({
      evidenceId: randomUUID(),
      roundId: participants.roundId,
      attackerParticipantId: participants.attackerParticipantId,
      targetParticipantId: participants.targetParticipantId,
      opaqueTokenHash: tokenHash(token),
      source: proximity.source,
      observedAt: proximity.observedAt,
      expiresAt: proximity.expiresAt,
    });

    const alertScope = `${participants.roundId}:${participants.targetParticipantId}:nearby`;
    if (await this.throttle.claim(alertScope, LOCATION_POLICY.nearbyAlertThrottleMs)) {
      await this.alerts.emit({
        recipientParticipantId: participants.targetParticipantId,
        roundId: participants.roundId,
        observedAt: proximity.observedAt,
        expiresAt: proximity.expiresAt,
      });
    }

    return { proximityToken: token, expiresAt: proximity.expiresAt.toISOString() };
  }

  async authorizeInfectionAttempt(input: {
    readonly proximityToken: string;
    readonly attackerParticipantId: string;
    readonly idempotencyKey: string;
    readonly lastNewAttemptAt: Date | null;
  }): Promise<InfectionAttemptAuthorization> {
    const now = this.clock.now();
    const capability = await this.evidence.consumeCapability({
      opaqueTokenHash: tokenHash(input.proximityToken),
      attackerParticipantId: input.attackerParticipantId,
      idempotencyKey: input.idempotencyKey,
      consumedAt: now,
      lastNewAttemptAt: input.lastNewAttemptAt,
      minimumIntervalMs: LOCATION_POLICY.infectionAttemptIntervalMs,
    });
    if (capability === null) {
      throw new ProximityAuthorizationError('TARGET_NOT_NEARBY');
    }
    if ('rateLimited' in capability) {
      throw new ProximityAuthorizationError('RATE_LIMITED');
    }
    return {
      proximityEvidenceId: capability.evidenceId,
      roundId: capability.roundId,
      attackerParticipantId: capability.attackerParticipantId,
      targetParticipantId: capability.targetParticipantId,
      idempotencyKey: input.idempotencyKey,
    };
  }
}
