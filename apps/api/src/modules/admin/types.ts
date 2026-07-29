import type { SessionPrincipal } from '../auth/service';

export interface AdministratorIdentity {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: 'administrator';
}

export interface AuthorizedAdministrator {
  readonly accountId: string;
  readonly identity: AdministratorIdentity;
  readonly playerId: string;
  readonly sessionId: string;
}

export interface AdminRoundRecord {
  readonly id: string;
  readonly name: string;
  readonly status: 'scheduled' | 'active' | 'completed' | 'canceled';
  readonly startsAt: string;
  readonly endedAt: string | null;
  readonly participantCount: number;
  readonly survivorCount: number;
  readonly zombieCount: number;
  readonly simulatedParticipantCount?: number;
  readonly eventRevision: number;
  readonly winningSide?: 'humans' | 'zombies' | null;
  readonly winnerPlayerId?: string | null;
  readonly finalStandStartedAt?: string | null;
  readonly finalStandEndsAt?: string | null;
  readonly safetyEndsAt?: string | null;
  readonly readiness?: RoundReadinessView;
}

export interface AdminRoundView extends AdminRoundRecord {
  readonly environment: 'development' | 'production';
}

export interface RoundInviteView {
  readonly id: string;
  readonly roundId: string;
  readonly label: string;
  readonly code: string;
  readonly uses: number;
  readonly maxUses: number | null;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

export interface RoundReadinessView {
  readonly eligible: number;
  readonly forfeited: number;
  readonly joined: number;
  readonly pushReady: number;
  readonly total: number;
}

export interface GeneralInviteView {
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly id: string;
  readonly maximumUses: number;
  readonly revokedAt: string | null;
  readonly roundId: string;
  readonly useCount: number;
}

export interface GeneralInviteCreatedView extends GeneralInviteView {
  readonly code: string;
}

export interface AdminPlayerView {
  readonly accountStatus: 'active' | 'deleted' | 'deletion_pending' | 'suspended';
  readonly activeRoundCount: number;
  readonly displayName: string;
  readonly joinedAt: string;
  readonly playerId: string;
  readonly reportCount: number;
}

export interface RoundOperationsStore {
  cancelRound(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<{
    readonly acceptedAt: string;
    readonly eventRevision: number;
    readonly playerIds: readonly string[];
    readonly roundId: string;
    readonly status: 'canceled';
  } | null>;
  createGeneralInvite(input: {
    readonly administratorAccountId: string;
    readonly expiresAt: Date;
    readonly idempotencyKey: string;
    readonly maximumUses: number;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<
    | { readonly kind: 'created'; readonly invite: GeneralInviteCreatedView }
    | { readonly kind: 'already-created' | 'not-found' | 'not-scheduled' }
  >;
  createRound(input: {
    readonly administratorAccountId: string;
    readonly name: string;
    readonly now: Date;
    readonly requestId: string;
    readonly safetyEndsAt: Date;
    readonly startsAt: Date;
  }): Promise<{
    readonly acceptedAt: string;
    readonly eventRevision: number;
    readonly roundId: string;
    readonly status: 'active' | 'canceled' | 'completed' | 'scheduled';
  }>;
  getRound(roundId: string): Promise<AdminRoundRecord | null>;
  getRoundReadiness(roundId: string): Promise<RoundReadinessView | null>;
  listGeneralInvites(roundId: string): Promise<readonly GeneralInviteView[]>;
  listPlayers(input: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: string;
  }): Promise<{
    readonly page: { readonly nextCursor: string | null };
    readonly players: readonly AdminPlayerView[];
  }>;
  listRounds(input: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: string;
  }): Promise<{
    readonly page: { readonly nextCursor: string | null };
    readonly rounds: readonly AdminRoundRecord[];
  }>;
  revokeGeneralInvite(input: {
    readonly administratorAccountId: string;
    readonly inviteId: string;
    readonly now: Date;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<GeneralInviteView | null>;
}

export interface IncidentView {
  readonly id: string;
  readonly reporterPlayerId: string;
  readonly reporterLabel: string;
  readonly reportedPlayerId: string;
  readonly reportedLabel: string;
  readonly roundId: string | null;
  readonly category: 'harassment' | 'unsafe_behavior' | 'cheating' | 'inappropriate_name' | 'other';
  readonly description: string;
  readonly status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  readonly createdAt: string;
  readonly resolvedAt: string | null;
}

export interface RedactedRoundEventView {
  readonly id: string;
  readonly occurredAt: string;
  readonly revision: number;
  readonly category: string;
  readonly summary: string;
  readonly actorLabel: string | null;
  readonly subjectLabel: string | null;
  readonly locationDetail: 'redacted';
}

export interface RedactedAuditEventView {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorType: 'account' | 'admin' | 'service';
  readonly action: string;
  readonly subjectType: string;
  readonly outcome: 'accepted' | 'rejected' | 'failed';
}

export interface ModerationReceipt {
  readonly id: string;
  readonly playerId: string;
  readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
  readonly createdAt: string;
}

export type RepositoryMutationResult<T> =
  | { readonly kind: 'applied' | 'duplicate'; readonly value: T }
  | { readonly kind: 'not-found' | 'conflict' };

export interface AdministratorIdentityStore {
  findAdministratorIdentity(accountId: string): Promise<AdministratorIdentity | null>;
}

export interface AdminStore extends AdministratorIdentityStore {
  readonly environment: 'development' | 'production';
  listAdminRounds(limit: number): Promise<readonly AdminRoundRecord[]>;
  listInvites(roundId: string): Promise<readonly RoundInviteView[]>;
  createInvite(input: {
    readonly administratorAccountId: string;
    readonly expiresAt: Date;
    readonly label: string;
    readonly maxUses: number | null;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<RoundInviteView | null>;
  revokeInvite(input: {
    readonly administratorAccountId: string;
    readonly inviteId: string;
    readonly now: Date;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<RoundInviteView | null>;
  listIncidents(limit: number): Promise<readonly IncidentView[]>;
  applyModeration(input: {
    readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: string;
    readonly reportId: string | null;
    readonly requestId: string;
  }): Promise<ModerationReceipt | null>;
  forfeitPlayer(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<RepositoryMutationResult<{ readonly createdAt: string }>>;
  listRedactedEvents(roundId: string, limit: number): Promise<readonly RedactedRoundEventView[]>;
  listAuditEvents(limit: number): Promise<readonly RedactedAuditEventView[]>;
}

export interface AdministratorRateLimiter {
  consume(input: {
    readonly accountId: string;
    readonly action: string;
    readonly now: Date;
  }): boolean | Promise<boolean>;
}

export type AuthenticatedSessionPrincipal = SessionPrincipal;
