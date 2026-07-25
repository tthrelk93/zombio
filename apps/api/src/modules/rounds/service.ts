import { createHash, randomBytes } from 'node:crypto';

import type { AccountStatus, ParticipantState, RoundStatus } from '@zombio/contracts';

import { ApiModuleError } from '../auth/errors';
import type { ConsentRequirement, SessionPrincipal } from '../auth/service';
import type { Clock } from '../auth/tokens';

export interface RoundSummaryView {
  readonly endedAt: string | null;
  readonly id: string;
  readonly name: string;
  readonly participantCount: number;
  readonly startsAt: string;
  readonly status: RoundStatus;
  readonly survivorCount: number;
  readonly zombieCount: number;
}

export interface ParticipantView {
  readonly immunityEndsAt: string | null;
  readonly incubationEndsAt: string | null;
  readonly infectionAttemptId: string | null;
  readonly joinedAt: string;
  readonly playerId: string;
  readonly revision: number;
  readonly roundId: string;
  readonly state: ParticipantState;
}

export interface RoundStateView {
  readonly revision: number;
  readonly round: RoundSummaryView;
  readonly self: ParticipantView | null;
  readonly winnerPlayerId: string | null;
}

export interface RoundListView {
  readonly page: { readonly nextCursor: string | null };
  readonly rounds: readonly RoundSummaryView[];
}

export type JoinRoundStoreResult =
  | { readonly kind: 'joined'; readonly participant: ParticipantView }
  | {
      readonly kind:
        | 'account-disabled'
        | 'consent-required'
        | 'eligibility-required'
        | 'idempotency-conflict'
        | 'invite-invalid'
        | 'not-found'
        | 'not-joinable';
    };

export type CreateInviteStoreResult =
  | { readonly kind: 'created' }
  | { readonly kind: 'not-found' | 'not-scheduled' };

export type StartRoundStoreResult =
  | {
      readonly eligibleParticipantCount: number;
      readonly kind: 'activated' | 'canceled';
      readonly roundId: string;
    }
  | { readonly kind: 'not-due' | 'not-found' | 'not-scheduled' };

export interface RoundStore {
  listRounds(input: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: RoundStatus;
  }): Promise<RoundListView>;
  getRoundState(roundId: string, playerId: string): Promise<RoundStateView | null>;
  joinRound(input: {
    readonly accountId: string;
    readonly consent: ConsentRequirement;
    readonly idempotencyKey: string;
    readonly inviteCodeHash: Uint8Array;
    readonly now: Date;
    readonly playerId: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<JoinRoundStoreResult>;
  createRoundInvite(input: {
    readonly codeHash: Uint8Array;
    readonly creatorAccountId: string;
    readonly expiresAt: Date;
    readonly inviteId: string;
    readonly now: Date;
    readonly roundId: string;
    readonly uses: number;
  }): Promise<CreateInviteStoreResult>;
  startScheduledRound(input: {
    readonly consent: ConsentRequirement;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<StartRoundStoreResult>;
}

export interface RoundInvite {
  readonly code: string;
  readonly expiresAt: string;
}

export interface ServiceActor {
  readonly actorId: string;
  readonly actorType: 'service';
}

export class InviteCodeCodec {
  issue(): { readonly code: string; readonly hash: Uint8Array } {
    const code = randomBytes(24).toString('base64url');
    return { code, hash: this.hash(code) };
  }

  hash(code: string): Uint8Array {
    return createHash('sha256').update(code, 'utf8').digest();
  }
}

export interface RoundServiceOptions {
  readonly consent: ConsentRequirement;
}

export class RoundService {
  private readonly clock: Clock;
  private readonly consent: ConsentRequirement;
  private readonly invites: InviteCodeCodec;
  private readonly store: RoundStore;

  constructor(
    dependencies: {
      readonly clock: Clock;
      readonly invites?: InviteCodeCodec;
      readonly store: RoundStore;
    },
    options: RoundServiceOptions,
  ) {
    this.clock = dependencies.clock;
    this.invites = dependencies.invites ?? new InviteCodeCodec();
    this.store = dependencies.store;
    this.consent = options.consent;
  }

  listRounds(input: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: RoundStatus;
  }): Promise<RoundListView> {
    return this.store.listRounds(input);
  }

  async getRound(roundId: string, principal: SessionPrincipal): Promise<RoundStateView> {
    const state = await this.store.getRoundState(roundId, principal.playerId);
    if (state === null) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round was not found', 404);
    }
    return state;
  }

  async joinRound(
    roundId: string,
    principal: SessionPrincipal,
    input: { readonly idempotencyKey: string },
    inviteCode: string,
    requestId: string,
  ): Promise<ParticipantView> {
    const result = await this.store.joinRound({
      accountId: principal.accountId,
      consent: this.consent,
      idempotencyKey: input.idempotencyKey,
      inviteCodeHash: this.invites.hash(inviteCode),
      now: this.clock.now(),
      playerId: principal.playerId,
      requestId,
      roundId,
    });

    switch (result.kind) {
      case 'joined':
        return result.participant;
      case 'account-disabled':
      case 'eligibility-required':
        throw new ApiModuleError('ACCOUNT_DISABLED', 'The account is not eligible to join', 403);
      case 'consent-required':
        throw new ApiModuleError('CONSENT_REQUIRED', 'Current consent is required', 403);
      case 'idempotency-conflict':
        throw new ApiModuleError(
          'IDEMPOTENCY_CONFLICT',
          'The idempotency key was used for another request',
          409,
        );
      case 'invite-invalid':
        throw new ApiModuleError('ROUND_NOT_JOINABLE', 'The round invite is invalid or expired', 409);
      case 'not-joinable':
        throw new ApiModuleError('ROUND_NOT_JOINABLE', 'The round is not joinable', 409);
      case 'not-found':
        throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round was not found', 404);
    }
  }

  async issueInvite(
    roundId: string,
    actor: ServiceActor,
    options: { readonly expiresAt: Date; readonly inviteId: string; readonly uses: number },
  ): Promise<RoundInvite> {
    if (actor.actorType !== 'service' || actor.actorId.length === 0) {
      throw new ApiModuleError('AUTH_REQUIRED', 'A service identity is required', 401);
    }
    if (!Number.isSafeInteger(options.uses) || options.uses < 1) {
      throw new ApiModuleError('VALIDATION_FAILED', 'Invite uses must be a positive integer', 400);
    }
    if (options.expiresAt.getTime() <= this.clock.now().getTime()) {
      throw new ApiModuleError('VALIDATION_FAILED', 'Invite expiry must be in the future', 400);
    }

    const invitation = this.invites.issue();
    const result = await this.store.createRoundInvite({
      codeHash: invitation.hash,
      creatorAccountId: actor.actorId,
      expiresAt: options.expiresAt,
      inviteId: options.inviteId,
      now: this.clock.now(),
      roundId,
      uses: options.uses,
    });
    if (result.kind === 'not-found') {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round was not found', 404);
    }
    if (result.kind === 'not-scheduled') {
      throw new ApiModuleError('ROUND_NOT_JOINABLE', 'Invites require a scheduled round', 409);
    }
    return { code: invitation.code, expiresAt: options.expiresAt.toISOString() };
  }

  async startScheduledRound(roundId: string, requestId: string): Promise<StartRoundStoreResult> {
    return this.store.startScheduledRound({
      consent: this.consent,
      now: this.clock.now(),
      requestId,
      roundId,
    });
  }
}

export interface RoundJoinAccessSnapshot {
  readonly accountStatus: AccountStatus;
  readonly adultEligible: boolean;
  readonly currentConsent: boolean;
  readonly inviteValid: boolean;
  readonly roundStatus: RoundStatus;
  readonly startsAt: Date;
}

export class RoundJoinPolicy {
  evaluate(snapshot: RoundJoinAccessSnapshot, now: Date): JoinRoundStoreResult['kind'] | null {
    if (snapshot.accountStatus !== 'active') return 'account-disabled';
    if (!snapshot.adultEligible) return 'eligibility-required';
    if (!snapshot.currentConsent) return 'consent-required';
    if (snapshot.roundStatus !== 'scheduled' || snapshot.startsAt.getTime() <= now.getTime()) {
      return 'not-joinable';
    }
    if (!snapshot.inviteValid) return 'invite-invalid';
    return null;
  }
}
