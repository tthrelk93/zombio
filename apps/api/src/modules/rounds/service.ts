import { randomUUID } from 'node:crypto';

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
  readonly rounds: RoundSummaryView[];
}

export interface RoundRosterView {
  readonly roundId: string;
  readonly members: {
    readonly displayName: string;
    readonly playerId: string;
  }[];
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
        | 'not-joinable'
        | 'round-forfeited';
    };

export type CreateInviteStoreResult =
  | { readonly invite: RoundInviteReceipt; readonly kind: 'created' }
  | {
      readonly kind: 'idempotency-conflict' | 'invitee-not-found' | 'not-found' | 'not-scheduled';
    };

export interface RoundInviteReceipt {
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly inviteePlayerId: string;
  readonly inviteId: string;
  readonly roundId: string;
}

export interface RoundForfeitReceipt {
  readonly forfeitedAt: string;
  readonly playerId: string;
  readonly reason: 'connectivity' | 'player_request' | 'safety';
  readonly roundId: string;
}

export type ForfeitRoundStoreResult =
  | { readonly forfeit: RoundForfeitReceipt; readonly kind: 'forfeited' }
  | {
      readonly kind: 'idempotency-conflict' | 'not-active' | 'not-found' | 'not-participant';
    };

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
    readonly playerId: string;
    readonly status?: RoundStatus;
  }): Promise<RoundListView>;
  getRoundState(roundId: string, playerId: string): Promise<RoundStateView | null>;
  getRoundRoster?(roundId: string, playerId: string): Promise<RoundRosterView | null>;
  joinRound(input: {
    readonly accountId: string;
    readonly consent: ConsentRequirement;
    readonly idempotencyKey: string;
    readonly inviteCode: string;
    readonly now: Date;
    readonly playerId: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<JoinRoundStoreResult>;
  createRoundInvite(input: {
    readonly creatorAccountId: string;
    readonly expiresAt: Date;
    readonly idempotencyKey: string;
    readonly inviteePlayerId: string;
    readonly inviteId: string;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<CreateInviteStoreResult>;
  forfeitRound(input: {
    readonly accountId: string;
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: 'connectivity' | 'player_request' | 'safety';
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<ForfeitRoundStoreResult>;
  startScheduledRound(input: {
    readonly consent: ConsentRequirement;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<StartRoundStoreResult>;
}

export interface RoundServiceOptions {
  readonly consent: ConsentRequirement;
}

export class RoundService {
  private readonly clock: Clock;
  private readonly consent: ConsentRequirement;
  private readonly locationStops:
    { readonly deleteRound: (roundId: string, playerId: string) => Promise<void> } | undefined;
  private readonly store: RoundStore;

  constructor(
    dependencies: {
      readonly clock: Clock;
      readonly store: RoundStore;
      readonly locationStops?: {
        readonly deleteRound: (roundId: string, playerId: string) => Promise<void>;
      };
    },
    options: RoundServiceOptions,
  ) {
    this.clock = dependencies.clock;
    this.store = dependencies.store;
    this.locationStops = dependencies.locationStops;
    this.consent = options.consent;
  }

  listRounds(
    principal: SessionPrincipal,
    input: {
      readonly cursor?: string;
      readonly limit: number;
      readonly status?: RoundStatus;
    },
  ): Promise<RoundListView> {
    return this.store.listRounds({ ...input, playerId: principal.playerId });
  }

  async getRound(roundId: string, principal: SessionPrincipal): Promise<RoundStateView> {
    const state = await this.store.getRoundState(roundId, principal.playerId);
    if (state === null) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round was not found', 404);
    }
    return state;
  }

  async getRoundRoster(roundId: string, principal: SessionPrincipal): Promise<RoundRosterView> {
    if (this.store.getRoundRoster === undefined) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round roster was not found', 404);
    }
    const roster = await this.store.getRoundRoster(roundId, principal.playerId);
    if (roster === null) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round roster was not found', 404);
    }
    return roster;
  }

  async joinRound(
    roundId: string,
    principal: SessionPrincipal,
    input: { readonly idempotencyKey: string; readonly inviteCode: string },
    requestId: string,
  ): Promise<ParticipantView> {
    const result = await this.store.joinRound({
      accountId: principal.accountId,
      consent: this.consent,
      idempotencyKey: input.idempotencyKey,
      inviteCode: input.inviteCode,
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
        throw new ApiModuleError(
          'ROUND_NOT_JOINABLE',
          'The round invite is invalid or expired',
          409,
        );
      case 'not-joinable':
        throw new ApiModuleError('ROUND_NOT_JOINABLE', 'The round is not joinable', 409);
      case 'round-forfeited':
        throw new ApiModuleError('ROUND_FORFEITED', 'The player already forfeited this round', 409);
      case 'not-found':
        throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round was not found', 404);
    }
  }

  async createInvite(
    roundId: string,
    principal: SessionPrincipal,
    input: {
      readonly expiresAt: string;
      readonly idempotencyKey: string;
      readonly inviteePlayerId: string;
    },
    requestId: string,
  ): Promise<RoundInviteReceipt> {
    const now = this.clock.now();
    const expiresAt = new Date(input.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw new ApiModuleError('VALIDATION_FAILED', 'Invite expiry must be in the future', 400);
    }

    const result = await this.store.createRoundInvite({
      creatorAccountId: principal.accountId,
      expiresAt,
      idempotencyKey: input.idempotencyKey,
      inviteePlayerId: input.inviteePlayerId,
      inviteId: randomUUID(),
      now,
      requestId,
      roundId,
    });
    if (result.kind === 'not-found') {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round was not found', 404);
    }
    if (result.kind === 'not-scheduled') {
      throw new ApiModuleError('ROUND_NOT_JOINABLE', 'Invites require a scheduled round', 409);
    }
    if (result.kind === 'invitee-not-found') {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The invited player was not found', 404);
    }
    if (result.kind === 'idempotency-conflict') {
      throw new ApiModuleError(
        'IDEMPOTENCY_CONFLICT',
        'The idempotency key was used for another invite',
        409,
      );
    }
    if (result.kind !== 'created') {
      throw new ApiModuleError('INTERNAL_ERROR', 'Invite creation returned an invalid result', 500);
    }
    return {
      createdAt: result.invite.createdAt,
      expiresAt: result.invite.expiresAt,
      inviteePlayerId: result.invite.inviteePlayerId,
      inviteId: result.invite.inviteId,
      roundId: result.invite.roundId,
    };
  }

  async forfeitRound(
    roundId: string,
    principal: SessionPrincipal,
    input: {
      readonly idempotencyKey: string;
      readonly reason: 'connectivity' | 'player_request' | 'safety';
    },
    requestId: string,
  ): Promise<RoundForfeitReceipt> {
    const result = await this.store.forfeitRound({
      accountId: principal.accountId,
      idempotencyKey: input.idempotencyKey,
      now: this.clock.now(),
      playerId: principal.playerId,
      reason: input.reason,
      requestId,
      roundId,
    });
    switch (result.kind) {
      case 'forfeited':
        await this.locationStops?.deleteRound(roundId, principal.playerId);
        return result.forfeit;
      case 'idempotency-conflict':
        throw new ApiModuleError(
          'IDEMPOTENCY_CONFLICT',
          'The idempotency key was used for another forfeit',
          409,
        );
      case 'not-active':
        throw new ApiModuleError('ROUND_NOT_ACTIVE', 'The round cannot be forfeited', 409);
      case 'not-participant':
        throw new ApiModuleError('PARTICIPANT_NOT_FOUND', 'The participant was not found', 404);
      case 'not-found':
        throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The round was not found', 404);
    }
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

export function createRoundService(
  dependencies: ConstructorParameters<typeof RoundService>[0],
  options: RoundServiceOptions,
): RoundService {
  return new RoundService(dependencies, options);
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
