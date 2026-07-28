import { createHash, timingSafeEqual } from 'node:crypto';

import type {
  AccountStatus,
  AdultEligibilityStatus,
  ParticipantState,
  Platform,
  RoundStatus,
} from '@zombio/contracts';
import { sql, type Kysely, type Transaction } from 'kysely';

import type { Database } from '../schema';

type DatabaseExecutor = Kysely<Database> | Transaction<Database>;

export interface ConsentVersions {
  readonly privacyVersion: string;
  readonly termsVersion: string;
}

export interface AccountView {
  readonly adultEligibility: AdultEligibilityStatus;
  readonly createdAt: string;
  readonly displayName: string;
  readonly email: string;
  readonly id: string;
  readonly status: AccountStatus;
}

export interface AccountAccessState {
  readonly accountStatus: AccountStatus;
  readonly adultEligible: boolean;
  readonly currentConsent: boolean;
}

export interface AuthCredential extends AccountAccessState {
  readonly accountId: string;
  readonly passwordHash: string;
  readonly playerId: string;
}

export interface SessionIdentity {
  readonly accountId: string;
  readonly deviceId: string;
  readonly playerId: string;
  readonly sessionId: string;
}

export interface SessionPrincipal extends AccountAccessState {
  readonly accountId: string;
  readonly playerId: string;
  readonly sessionId: string;
}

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

export interface RoundRosterView {
  readonly roundId: string;
  readonly members: {
    readonly displayName: string;
    readonly playerId: string;
  }[];
}

type RefreshRotationResult =
  | { readonly kind: 'rotated'; readonly session: SessionIdentity }
  | { readonly kind: 'expired' | 'invalid' | 'reused' };

type JoinRoundResult =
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

interface InviteMetadata {
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly inviteePlayerId: string;
  readonly inviteId: string;
  readonly kind: 'round-invite';
  readonly roundId: string;
}

const JOIN_IDEMPOTENCY_LIFETIME_MS = 24 * 60 * 60_000;

export class IdentityRoundsRepository {
  constructor(private readonly database: Kysely<Database>) {}

  async createAccount(input: {
    readonly consent: {
      readonly locationProcessingAcceptedAt: string;
      readonly privacyVersion: string;
      readonly termsVersion: string;
    };
    readonly displayName: string;
    readonly eligibility: {
      readonly attestedAt: Date;
      readonly policyVersion: string;
    };
    readonly email: string;
    readonly now: Date;
    readonly passwordHash: string;
    readonly requestId: string;
  }): Promise<
    | { readonly kind: 'created'; readonly account: AccountView }
    | { readonly kind: 'email-conflict' }
  > {
    try {
      const account = await this.database.transaction().execute(async (transaction) => {
        const inserted = await transaction
          .insertInto('accounts')
          .values({
            deleted_at: null,
            email: input.email,
            password_hash: input.passwordHash,
            status: 'active',
          })
          .returning(['created_at', 'email', 'id', 'status'])
          .executeTakeFirstOrThrow();
        const player = await transaction
          .insertInto('players')
          .values({
            account_id: inserted.id,
            display_name: input.displayName,
          })
          .returning(['display_name'])
          .executeTakeFirstOrThrow();

        await transaction
          .insertInto('account_consents')
          .values({
            account_id: inserted.id,
            location_processing_accepted_at: input.consent.locationProcessingAcceptedAt,
            privacy_version: input.consent.privacyVersion,
            terms_version: input.consent.termsVersion,
          })
          .execute();
        await transaction
          .insertInto('adult_eligibility_decisions')
          .values({
            account_id: inserted.id,
            attested_at: input.eligibility.attestedAt,
            policy_version: input.eligibility.policyVersion,
            status: 'eligible',
          })
          .execute();
        await this.insertAudit(transaction, {
          action: 'eligibility.adult_verified',
          actorId: inserted.id,
          actorType: 'account',
          context: { policyVersion: input.eligibility.policyVersion },
          now: input.now,
          outcome: 'accepted',
          requestId: input.requestId,
          subjectId: inserted.id,
          subjectType: 'account',
        });
        await this.insertAudit(transaction, {
          action: 'consent.recorded',
          actorId: inserted.id,
          actorType: 'account',
          context: {
            privacyVersion: input.consent.privacyVersion,
            termsVersion: input.consent.termsVersion,
          },
          now: input.now,
          outcome: 'accepted',
          requestId: input.requestId,
          subjectId: inserted.id,
          subjectType: 'account',
        });

        return {
          adultEligibility: 'eligible',
          createdAt: databaseDate(inserted.created_at).toISOString(),
          displayName: player.display_name,
          email: inserted.email,
          id: inserted.id,
          status: inserted.status,
        } satisfies AccountView;
      });
      return { account, kind: 'created' };
    } catch (error) {
      if (isUniqueViolation(error, 'accounts_email_key')) {
        return { kind: 'email-conflict' };
      }
      throw error;
    }
  }

  async getAccount(accountId: string): Promise<AccountView | null> {
    const account = await this.database
      .selectFrom('accounts')
      .innerJoin('players', 'players.account_id', 'accounts.id')
      .select([
        'accounts.created_at',
        'accounts.email',
        'accounts.id',
        'accounts.status',
        'players.display_name',
      ])
      .where('accounts.id', '=', accountId)
      .where('accounts.status', '!=', 'deleted')
      .executeTakeFirst();
    if (account === undefined) return null;
    return mapAccount(account, await this.getAdultEligibilityStatus(this.database, accountId));
  }

  async updateDisplayName(
    accountId: string,
    displayName: string,
    _now: Date,
  ): Promise<AccountView | null> {
    const updated = await this.database
      .updateTable('players')
      .set({ display_name: displayName })
      .from('accounts')
      .whereRef('accounts.id', '=', 'players.account_id')
      .where('accounts.id', '=', accountId)
      .where('accounts.status', '=', 'active')
      .returning(['players.account_id'])
      .executeTakeFirst();
    return updated === undefined ? null : this.getAccount(accountId);
  }

  async registerDevice(input: {
    readonly accountId: string;
    readonly appVersion: string;
    readonly ciphertext: Uint8Array;
    readonly deviceId: string;
    readonly hash: Uint8Array;
    readonly locale: string;
    readonly now: Date;
    readonly platform: Platform;
    readonly timeZone: string;
  }): Promise<
    | {
        readonly kind: 'registered';
        readonly registration: {
          readonly deviceId: string;
          readonly platform: Platform;
          readonly registeredAt: string;
        };
      }
    | { readonly kind: 'owned-by-another-account' }
  > {
    return this.database.transaction().execute(async (transaction) => {
      const existing = await transaction
        .selectFrom('devices')
        .select(['account_id', 'registered_at'])
        .where('id', '=', input.deviceId)
        .forUpdate()
        .executeTakeFirst();
      if (existing !== undefined && existing.account_id !== input.accountId) {
        return { kind: 'owned-by-another-account' } as const;
      }

      const registeredAt =
        existing === undefined ? input.now : databaseDate(existing.registered_at);
      if (existing === undefined) {
        await transaction
          .insertInto('devices')
          .values({
            account_id: input.accountId,
            app_version: input.appVersion,
            id: input.deviceId,
            last_seen_at: input.now,
            locale: input.locale,
            platform: input.platform,
            push_token_ciphertext: input.ciphertext,
            push_token_hash: input.hash,
            revoked_at: null,
            time_zone: input.timeZone,
          })
          .execute();
      } else {
        await transaction
          .updateTable('devices')
          .set({
            app_version: input.appVersion,
            last_seen_at: input.now,
            locale: input.locale,
            platform: input.platform,
            push_token_ciphertext: input.ciphertext,
            push_token_hash: input.hash,
            revoked_at: null,
            time_zone: input.timeZone,
          })
          .where('id', '=', input.deviceId)
          .execute();
      }

      return {
        kind: 'registered',
        registration: {
          deviceId: input.deviceId,
          platform: input.platform,
          registeredAt: registeredAt.toISOString(),
        },
      } as const;
    });
  }

  async requestAccountDeletion(input: {
    readonly accountId: string;
    readonly effectiveAt: Date;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<{ readonly effectiveAt: Date; readonly requestedAt: Date } | null> {
    return this.database.transaction().execute(async (transaction) => {
      const account = await transaction
        .selectFrom('accounts')
        .select(['id', 'status'])
        .where('id', '=', input.accountId)
        .forUpdate()
        .executeTakeFirst();
      if (account === undefined || account.status === 'deleted') return null;

      const existing = await transaction
        .selectFrom('account_deletion_requests')
        .select(['effective_at', 'requested_at'])
        .where('account_id', '=', input.accountId)
        .where('canceled_at', 'is', null)
        .where('completed_at', 'is', null)
        .executeTakeFirst();
      if (existing !== undefined) {
        return {
          effectiveAt: existing.effective_at,
          requestedAt: databaseDate(existing.requested_at),
        };
      }

      const deletion = await transaction
        .insertInto('account_deletion_requests')
        .values({
          account_id: input.accountId,
          canceled_at: null,
          completed_at: null,
          effective_at: input.effectiveAt,
        })
        .returning(['effective_at', 'requested_at'])
        .executeTakeFirstOrThrow();
      await transaction
        .updateTable('accounts')
        .set({ status: 'deletion_pending' })
        .where('id', '=', input.accountId)
        .execute();
      await transaction
        .updateTable('auth_sessions')
        .set({ revoked_at: input.now })
        .where('account_id', '=', input.accountId)
        .where('revoked_at', 'is', null)
        .execute();
      await transaction
        .updateTable('devices')
        .set({ revoked_at: input.now })
        .where('account_id', '=', input.accountId)
        .where('revoked_at', 'is', null)
        .execute();
      await this.insertAudit(transaction, {
        action: 'account.deletion_requested',
        actorId: input.accountId,
        actorType: 'account',
        context: { effectiveAt: input.effectiveAt.toISOString() },
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: input.accountId,
        subjectType: 'account',
      });

      return {
        effectiveAt: deletion.effective_at,
        requestedAt: databaseDate(deletion.requested_at),
      };
    });
  }

  async withdrawConsent(input: {
    readonly accountId: string;
    readonly consent: 'location_processing' | 'privacy' | 'terms';
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly reason?: string;
    readonly requestId: string;
  }): Promise<
    | {
        readonly consent: 'location_processing' | 'privacy' | 'terms';
        readonly kind: 'withdrawn';
        readonly withdrawnAt: Date;
      }
    | { readonly kind: 'idempotency-conflict' | 'not-found' }
  > {
    return this.database.transaction().execute(async (transaction) => {
      const account = await transaction
        .selectFrom('accounts')
        .select(['id', 'status'])
        .where('id', '=', input.accountId)
        .forUpdate()
        .executeTakeFirst();
      if (account === undefined || account.status === 'deleted') return { kind: 'not-found' };

      const existing = await transaction
        .selectFrom('consent_withdrawals')
        .select(['consent', 'reason', 'withdrawn_at'])
        .where('account_id', '=', input.accountId)
        .where('idempotency_key', '=', input.idempotencyKey)
        .executeTakeFirst();
      if (existing !== undefined) {
        if (existing.consent !== input.consent || existing.reason !== (input.reason ?? null)) {
          return { kind: 'idempotency-conflict' };
        }
        return {
          consent: existing.consent,
          kind: 'withdrawn',
          withdrawnAt: databaseDate(existing.withdrawn_at),
        };
      }

      const withdrawal = await transaction
        .insertInto('consent_withdrawals')
        .values({
          account_id: input.accountId,
          consent: input.consent,
          idempotency_key: input.idempotencyKey,
          reason: input.reason ?? null,
          withdrawn_at: input.now,
        })
        .returning(['consent', 'withdrawn_at'])
        .executeTakeFirstOrThrow();

      await transaction
        .updateTable('auth_sessions')
        .set({ revoked_at: input.now })
        .where('account_id', '=', input.accountId)
        .where('revoked_at', 'is', null)
        .execute();
      await this.insertAudit(transaction, {
        action: 'consent.withdrawn',
        actorId: input.accountId,
        actorType: 'account',
        context: { consent: input.consent },
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: input.accountId,
        subjectType: 'account',
      });
      return {
        consent: withdrawal.consent,
        kind: 'withdrawn',
        withdrawnAt: databaseDate(withdrawal.withdrawn_at),
      };
    });
  }

  async findCredentialByEmail(
    normalizedEmail: string,
    consent: ConsentVersions,
  ): Promise<AuthCredential | null> {
    const account = await this.database
      .selectFrom('accounts')
      .innerJoin('players', 'players.account_id', 'accounts.id')
      .select([
        'accounts.id as account_id',
        'accounts.password_hash',
        'accounts.status',
        'players.id as player_id',
      ])
      .where('accounts.email', '=', normalizedEmail)
      .executeTakeFirst();
    if (account === undefined) return null;

    const access = await this.getAccountAccessState(this.database, account.account_id, consent);
    if (access === null) return null;
    return {
      ...access,
      accountId: account.account_id,
      passwordHash: account.password_hash,
      playerId: account.player_id,
    };
  }

  async createSession(input: {
    readonly accountId: string;
    readonly deviceId: string;
    readonly expiresAt: Date;
    readonly issuedAt: Date;
    readonly refreshTokenHash: Uint8Array;
    readonly requestId: string;
  }): Promise<SessionIdentity> {
    return this.database.transaction().execute(async (transaction) => {
      const account = await transaction
        .selectFrom('accounts')
        .innerJoin('players', 'players.account_id', 'accounts.id')
        .select(['accounts.status', 'players.id as player_id'])
        .where('accounts.id', '=', input.accountId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (account.status !== 'active') throw new Error('Account is not active');

      await this.ensureSessionDevice(transaction, input.accountId, input.deviceId, input.issuedAt);
      const session = await transaction
        .insertInto('auth_sessions')
        .values({
          account_id: input.accountId,
          device_id: input.deviceId,
          expires_at: input.expiresAt,
          last_used_at: null,
          refresh_token_hash: input.refreshTokenHash,
          revoked_at: null,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();
      await this.insertAudit(transaction, {
        action: 'session.created',
        actorId: input.accountId,
        actorType: 'account',
        context: { deviceId: input.deviceId },
        now: input.issuedAt,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: session.id,
        subjectType: 'auth_session',
      });
      return {
        accountId: input.accountId,
        deviceId: input.deviceId,
        playerId: account.player_id,
        sessionId: session.id,
      };
    });
  }

  async rotateRefreshSession(input: {
    readonly consent: ConsentVersions;
    readonly currentTokenHash: Uint8Array;
    readonly nextExpiresAt: Date;
    readonly nextTokenHash: Uint8Array;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<RefreshRotationResult> {
    return this.database.transaction().execute(async (transaction) => {
      const current = await transaction
        .selectFrom('auth_sessions')
        .innerJoin('players', 'players.account_id', 'auth_sessions.account_id')
        .select([
          'auth_sessions.account_id',
          'auth_sessions.device_id',
          'auth_sessions.expires_at',
          'auth_sessions.id',
          'auth_sessions.revoked_at',
          'players.id as player_id',
        ])
        .where('auth_sessions.refresh_token_hash', '=', input.currentTokenHash)
        .forUpdate()
        .executeTakeFirst();
      if (current === undefined) return { kind: 'invalid' };

      const access = await this.getAccountAccessState(
        transaction,
        current.account_id,
        input.consent,
      );
      if (
        access === null ||
        access.accountStatus !== 'active' ||
        !access.adultEligible ||
        !access.currentConsent
      ) {
        await transaction
          .updateTable('auth_sessions')
          .set({ revoked_at: input.now })
          .where('account_id', '=', current.account_id)
          .where('revoked_at', 'is', null)
          .execute();
        await this.insertAudit(transaction, {
          action: 'session.refresh_access_revoked',
          actorId: current.account_id,
          actorType: 'account',
          context: {},
          now: input.now,
          outcome: 'rejected',
          requestId: input.requestId,
          subjectId: current.id,
          subjectType: 'auth_session',
        });
        return { kind: 'invalid' };
      }

      if (current.revoked_at !== null) {
        await transaction
          .updateTable('auth_sessions')
          .set({ revoked_at: input.now })
          .where('account_id', '=', current.account_id)
          .where('revoked_at', 'is', null)
          .execute();
        await this.insertAudit(transaction, {
          action: 'session.refresh_reuse_detected',
          actorId: current.account_id,
          actorType: 'account',
          context: {},
          now: input.now,
          outcome: 'rejected',
          requestId: input.requestId,
          subjectId: current.id,
          subjectType: 'auth_session',
        });
        return { kind: 'reused' };
      }

      if (current.expires_at.getTime() <= input.now.getTime()) {
        await transaction
          .updateTable('auth_sessions')
          .set({ revoked_at: input.now })
          .where('id', '=', current.id)
          .execute();
        await this.insertAudit(transaction, {
          action: 'session.refresh_expired',
          actorId: current.account_id,
          actorType: 'account',
          context: {},
          now: input.now,
          outcome: 'rejected',
          requestId: input.requestId,
          subjectId: current.id,
          subjectType: 'auth_session',
        });
        return { kind: 'expired' };
      }

      await transaction
        .updateTable('auth_sessions')
        .set({ last_used_at: input.now, revoked_at: input.now })
        .where('id', '=', current.id)
        .execute();
      const next = await transaction
        .insertInto('auth_sessions')
        .values({
          account_id: current.account_id,
          device_id: current.device_id,
          expires_at: input.nextExpiresAt,
          last_used_at: null,
          refresh_token_hash: input.nextTokenHash,
          revoked_at: null,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();
      await this.insertAudit(transaction, {
        action: 'session.refresh_rotated',
        actorId: current.account_id,
        actorType: 'account',
        context: { previousSessionId: current.id },
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: next.id,
        subjectType: 'auth_session',
      });

      return {
        kind: 'rotated',
        session: {
          accountId: current.account_id,
          deviceId: current.device_id,
          playerId: current.player_id,
          sessionId: next.id,
        },
      };
    });
  }

  async getSessionPrincipal(input: {
    readonly accountId: string;
    readonly consent: ConsentVersions;
    readonly now: Date;
    readonly sessionId: string;
  }): Promise<SessionPrincipal | null> {
    const session = await this.database
      .selectFrom('auth_sessions')
      .innerJoin('players', 'players.account_id', 'auth_sessions.account_id')
      .select(['players.id as player_id'])
      .where('auth_sessions.id', '=', input.sessionId)
      .where('auth_sessions.account_id', '=', input.accountId)
      .where('auth_sessions.revoked_at', 'is', null)
      .where('auth_sessions.expires_at', '>', input.now)
      .executeTakeFirst();
    if (session === undefined) return null;

    const access = await this.getAccountAccessState(this.database, input.accountId, input.consent);
    if (access === null) return null;
    return {
      ...access,
      accountId: input.accountId,
      playerId: session.player_id,
      sessionId: input.sessionId,
    };
  }

  async revokeSession(input: {
    readonly accountId: string;
    readonly now: Date;
    readonly requestId: string;
    readonly sessionId: string;
  }): Promise<void> {
    await this.database.transaction().execute(async (transaction) => {
      const session = await transaction
        .selectFrom('auth_sessions')
        .select(['id', 'revoked_at'])
        .where('id', '=', input.sessionId)
        .where('account_id', '=', input.accountId)
        .forUpdate()
        .executeTakeFirst();
      if (session === undefined || session.revoked_at !== null) return;

      await transaction
        .updateTable('auth_sessions')
        .set({ revoked_at: input.now })
        .where('id', '=', input.sessionId)
        .execute();
      await this.insertAudit(transaction, {
        action: 'session.logout',
        actorId: input.accountId,
        actorType: 'account',
        context: {},
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: input.sessionId,
        subjectType: 'auth_session',
      });
    });
  }

  async recordLoginRejected(input: {
    readonly accountId: string | null;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<void> {
    await this.insertAudit(this.database, {
      action: 'session.login',
      actorId: input.accountId,
      actorType: input.accountId === null ? 'service' : 'account',
      context: {},
      now: input.now,
      outcome: 'rejected',
      requestId: input.requestId,
      subjectId: input.accountId,
      subjectType: 'account',
    });
  }

  async listRounds(input: {
    readonly cursor?: string;
    readonly limit: number;
    readonly playerId: string;
    readonly status?: RoundStatus;
  }): Promise<{
    readonly page: { readonly nextCursor: string | null };
    readonly rounds: readonly RoundSummaryView[];
  }> {
    let query = this.database
      .selectFrom('rounds')
      .innerJoin('round_participants', 'round_participants.round_id', 'rounds.id')
      .selectAll('rounds')
      .where('round_participants.player_id', '=', input.playerId);
    if (input.status !== undefined) query = query.where('status', '=', input.status);
    if (input.cursor !== undefined) {
      const cursor = decodeCursor(input.cursor);
      if (cursor !== null) {
        query = query.where((expressions) =>
          expressions.or([
            expressions('rounds.starts_at', '>', cursor.startsAt),
            expressions.and([
              expressions('rounds.starts_at', '=', cursor.startsAt),
              expressions('rounds.id', '>', cursor.id),
            ]),
          ]),
        );
      }
    }

    const rows = await query
      .orderBy('rounds.starts_at', 'asc')
      .orderBy('rounds.id', 'asc')
      .limit(input.limit + 1)
      .execute();
    const selected = rows.slice(0, input.limit);
    const rounds = await Promise.all(
      selected.map((round) => this.mapRoundSummary(this.database, round)),
    );
    const last = selected.at(-1);
    return {
      page: {
        nextCursor:
          rows.length > input.limit && last !== undefined
            ? encodeCursor({ id: last.id, startsAt: last.starts_at })
            : null,
      },
      rounds,
    };
  }

  async getRoundRoster(
    roundId: string,
    requestingPlayerId: string,
  ): Promise<RoundRosterView | null> {
    const membership = await this.database
      .selectFrom('round_participants')
      .select(['id'])
      .where('round_id', '=', roundId)
      .where('player_id', '=', requestingPlayerId)
      .executeTakeFirst();
    if (membership === undefined) return null;

    const members = await this.database
      .selectFrom('round_participants')
      .innerJoin('players', 'players.id', 'round_participants.player_id')
      .select(['players.display_name', 'players.id'])
      .where('round_participants.round_id', '=', roundId)
      .orderBy('round_participants.joined_at', 'asc')
      .orderBy('round_participants.id', 'asc')
      .limit(25)
      .execute();
    return {
      members: members.map((member) => ({
        displayName: member.display_name,
        playerId: member.id,
      })),
      roundId,
    };
  }

  async getRoundState(roundId: string, playerId: string): Promise<RoundStateView | null> {
    const round = await this.database
      .selectFrom('rounds')
      .selectAll()
      .where('id', '=', roundId)
      .executeTakeFirst();
    if (round === undefined) return null;

    const participant = await this.database
      .selectFrom('round_participants')
      .selectAll()
      .where('round_id', '=', roundId)
      .where('player_id', '=', playerId)
      .executeTakeFirst();
    const forfeit =
      participant === undefined
        ? undefined
        : await this.database
            .selectFrom('round_forfeits')
            .select(['id'])
            .where('participant_id', '=', participant.id)
            .executeTakeFirst();
    return {
      revision: Number(round.event_revision),
      round: await this.mapRoundSummary(this.database, round),
      self:
        participant === undefined || forfeit !== undefined
          ? null
          : await this.mapParticipant(this.database, participant),
      winnerPlayerId: round.winner_player_id,
    };
  }

  async createRoundInvite(input: {
    readonly creatorAccountId: string;
    readonly expiresAt: Date;
    readonly idempotencyKey: string;
    readonly inviteePlayerId: string;
    readonly inviteId: string;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<
    | { readonly invite: InviteMetadata; readonly kind: 'created' }
    | {
        readonly kind: 'idempotency-conflict' | 'invitee-not-found' | 'not-found' | 'not-scheduled';
      }
  > {
    return this.database.transaction().execute(async (transaction) => {
      const round = await transaction
        .selectFrom('rounds')
        .select(['id', 'status'])
        .where('id', '=', input.roundId)
        .forUpdate()
        .executeTakeFirst();
      if (round === undefined) return { kind: 'not-found' } as const;
      if (round.status !== 'scheduled') return { kind: 'not-scheduled' } as const;

      const invitee = await transaction
        .selectFrom('players')
        .select(['id'])
        .where('id', '=', input.inviteePlayerId)
        .executeTakeFirst();
      if (invitee === undefined) return { kind: 'invitee-not-found' } as const;

      const scope = inviteScope(input.roundId, input.inviteePlayerId);
      const requestHash = hashInviteRequest(input.roundId, input.inviteePlayerId, input.expiresAt);
      const previous = await transaction
        .selectFrom('idempotency_records')
        .select(['request_hash', 'response_body', 'scope'])
        .where('account_id', '=', input.creatorAccountId)
        .where('scope', 'like', `${inviteScopePrefix(input.roundId)}%`)
        .where('idempotency_key', '=', input.idempotencyKey)
        .forUpdate()
        .executeTakeFirst();
      if (previous !== undefined) {
        const invite = readInviteMetadata(previous.response_body);
        if (
          previous.scope !== scope ||
          !equalBytes(previous.request_hash, requestHash) ||
          invite === null
        ) {
          return { kind: 'idempotency-conflict' } as const;
        }
        return { invite, kind: 'created' } as const;
      }

      const invite = {
        createdAt: input.now.toISOString(),
        expiresAt: input.expiresAt.toISOString(),
        inviteePlayerId: input.inviteePlayerId,
        inviteId: input.inviteId,
        kind: 'round-invite',
        roundId: input.roundId,
      } satisfies InviteMetadata;

      await transaction
        .insertInto('idempotency_records')
        .values({
          account_id: input.creatorAccountId,
          expires_at: input.expiresAt,
          idempotency_key: input.idempotencyKey,
          request_hash: requestHash,
          response_body: invite,
          response_status: 201,
          scope,
        })
        .execute();
      await this.insertAudit(transaction, {
        action: 'round.invite_created',
        actorId: input.creatorAccountId,
        actorType: 'account',
        context: {
          expiresAt: input.expiresAt.toISOString(),
          inviteePlayerId: input.inviteePlayerId,
        },
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: input.roundId,
        subjectType: 'round',
      });
      return { invite, kind: 'created' };
    });
  }

  async joinRound(input: {
    readonly accountId: string;
    readonly consent: ConsentVersions;
    readonly idempotencyKey: string;
    readonly inviteCode: string;
    readonly now: Date;
    readonly playerId: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<JoinRoundResult> {
    return this.database.transaction().execute(async (transaction) => {
      const priorForfeit = await transaction
        .selectFrom('round_forfeits')
        .innerJoin('round_participants', 'round_participants.id', 'round_forfeits.participant_id')
        .select(['round_forfeits.id'])
        .where('round_participants.round_id', '=', input.roundId)
        .where('round_participants.player_id', '=', input.playerId)
        .executeTakeFirst();
      if (priorForfeit !== undefined) return { kind: 'round-forfeited' };

      const scope = joinScope(input.roundId);
      const requestHash = hashJoinRequest(input.roundId, input.playerId, input.inviteCode);
      const previous = await transaction
        .selectFrom('idempotency_records')
        .select(['request_hash'])
        .where('account_id', '=', input.accountId)
        .where('scope', '=', scope)
        .where('idempotency_key', '=', input.idempotencyKey)
        .forUpdate()
        .executeTakeFirst();
      if (previous !== undefined) {
        if (!equalBytes(previous.request_hash, requestHash)) {
          return { kind: 'idempotency-conflict' };
        }
        const participant = await this.findParticipant(transaction, input.roundId, input.playerId);
        return participant === null
          ? { kind: 'idempotency-conflict' }
          : { kind: 'joined', participant };
      }

      const round = await transaction
        .selectFrom('rounds')
        .selectAll()
        .where('id', '=', input.roundId)
        .forUpdate()
        .executeTakeFirst();
      if (round === undefined) return { kind: 'not-found' };

      const player = await transaction
        .selectFrom('players')
        .innerJoin('accounts', 'accounts.id', 'players.account_id')
        .select(['accounts.status'])
        .where('players.id', '=', input.playerId)
        .where('players.account_id', '=', input.accountId)
        .executeTakeFirst();
      if (player === undefined) return { kind: 'not-found' };
      if (player.status !== 'active') return { kind: 'account-disabled' };

      const access = await this.getAccountAccessState(transaction, input.accountId, input.consent);
      if (access === null || !access.adultEligible) return { kind: 'eligibility-required' };
      if (!access.currentConsent) return { kind: 'consent-required' };
      if (round.status !== 'scheduled' || round.starts_at.getTime() <= input.now.getTime()) {
        return { kind: 'not-joinable' };
      }

      const targetedInvite = await transaction
        .selectFrom('idempotency_records')
        .select(['response_body'])
        .where('scope', '=', inviteScope(input.roundId, input.playerId))
        .where('expires_at', '>', input.now)
        .orderBy('created_at', 'desc')
        .forUpdate()
        .executeTakeFirst();
      const metadata =
        targetedInvite === undefined ? null : readInviteMetadata(targetedInvite.response_body);
      const targetedInviteValid =
        metadata !== null &&
        metadata.roundId === input.roundId &&
        metadata.inviteePlayerId === input.playerId &&
        metadata.inviteId === input.inviteCode;

      const generalInvite = targetedInviteValid
        ? undefined
        : await transaction
            .selectFrom('general_round_invitations')
            .select(['id', 'maximum_uses', 'use_count'])
            .where('round_id', '=', input.roundId)
            .where('code_hash', '=', hashGeneralInviteCode(input.inviteCode))
            .where('expires_at', '>', input.now)
            .where('revoked_at', 'is', null)
            .forUpdate()
            .executeTakeFirst();
      if (!targetedInviteValid && generalInvite === undefined) return { kind: 'invite-invalid' };

      const existing = await this.findParticipant(transaction, input.roundId, input.playerId);
      if (existing !== null) {
        await this.insertJoinIdempotency(transaction, input, scope, requestHash, existing);
        return { kind: 'joined', participant: existing };
      }

      if (generalInvite !== undefined) {
        const priorUse = await transaction
          .selectFrom('general_round_invitation_uses')
          .select(['invitation_id'])
          .where('invitation_id', '=', generalInvite.id)
          .where('player_id', '=', input.playerId)
          .executeTakeFirst();
        if (priorUse === undefined && generalInvite.use_count >= generalInvite.maximum_uses) {
          return { kind: 'invite-invalid' };
        }
      }

      const participant = await transaction
        .insertInto('round_participants')
        .values({
          immunity_ends_at: null,
          incubation_ends_at: null,
          infected_at: null,
          player_id: input.playerId,
          revision: 0,
          round_id: input.roundId,
          state: 'survivor',
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      const mappedParticipant = await this.mapParticipant(transaction, participant);

      if (generalInvite !== undefined) {
        await transaction
          .insertInto('general_round_invitation_uses')
          .values({ invitation_id: generalInvite.id, player_id: input.playerId })
          .onConflict((conflict) => conflict.columns(['invitation_id', 'player_id']).doNothing())
          .execute();
        await transaction
          .updateTable('general_round_invitations')
          .set({ use_count: sql`use_count + 1` })
          .where('id', '=', generalInvite.id)
          .execute();
      }

      await this.insertJoinIdempotency(transaction, input, scope, requestHash, mappedParticipant);

      const revision = await this.nextRoundRevision(transaction, input.roundId, input.now);
      await transaction
        .insertInto('round_events')
        .values({
          actor_participant_id: participant.id,
          event_type: 'round.participant_joined',
          infection_attempt_id: null,
          occurred_at: input.now,
          payload: {},
          request_id: input.requestId,
          revision,
          round_id: input.roundId,
          subject_participant_id: participant.id,
        })
        .execute();
      await this.insertAudit(transaction, {
        action: 'round.join',
        actorId: input.accountId,
        actorType: 'account',
        context: {},
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: input.roundId,
        subjectType: 'round',
      });
      return { kind: 'joined', participant: mappedParticipant };
    });
  }

  async forfeitRound(input: {
    readonly accountId: string;
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: 'connectivity' | 'player_request' | 'safety';
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<
    | {
        readonly forfeit: {
          readonly forfeitedAt: string;
          readonly playerId: string;
          readonly reason: 'connectivity' | 'player_request' | 'safety';
          readonly roundId: string;
        };
        readonly kind: 'forfeited';
      }
    | {
        readonly kind: 'idempotency-conflict' | 'not-active' | 'not-found' | 'not-participant';
      }
  > {
    return this.database.transaction().execute(async (transaction) => {
      const round = await transaction
        .selectFrom('rounds')
        .select(['id', 'status'])
        .where('id', '=', input.roundId)
        .forUpdate()
        .executeTakeFirst();
      if (round === undefined) return { kind: 'not-found' } as const;
      if (round.status !== 'scheduled' && round.status !== 'active') {
        return { kind: 'not-active' } as const;
      }

      const participant = await transaction
        .selectFrom('round_participants')
        .select(['id', 'player_id'])
        .where('round_id', '=', input.roundId)
        .where('player_id', '=', input.playerId)
        .forUpdate()
        .executeTakeFirst();
      if (participant === undefined) return { kind: 'not-participant' } as const;

      const existing = await transaction
        .selectFrom('round_forfeits')
        .select(['forfeited_at', 'idempotency_key', 'reason'])
        .where('participant_id', '=', participant.id)
        .executeTakeFirst();
      if (existing !== undefined) {
        if (existing.idempotency_key !== input.idempotencyKey || existing.reason !== input.reason) {
          return { kind: 'idempotency-conflict' } as const;
        }
        return {
          forfeit: {
            forfeitedAt: databaseDate(existing.forfeited_at).toISOString(),
            playerId: participant.player_id,
            reason: existing.reason,
            roundId: input.roundId,
          },
          kind: 'forfeited',
        } as const;
      }

      const inserted = await transaction
        .insertInto('round_forfeits')
        .values({
          idempotency_key: input.idempotencyKey,
          participant_id: participant.id,
          reason: input.reason,
        })
        .returning(['forfeited_at', 'reason'])
        .executeTakeFirstOrThrow();
      const revision = await this.nextRoundRevision(transaction, input.roundId, input.now);
      await transaction
        .insertInto('round_events')
        .values({
          actor_participant_id: participant.id,
          event_type: 'round.participant_forfeited',
          infection_attempt_id: null,
          occurred_at: input.now,
          payload: { reason: input.reason },
          request_id: input.requestId,
          revision,
          round_id: input.roundId,
          subject_participant_id: participant.id,
        })
        .execute();
      await this.insertAudit(transaction, {
        action: 'round.forfeit',
        actorId: input.accountId,
        actorType: 'account',
        context: { reason: input.reason },
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: input.roundId,
        subjectType: 'round',
      });
      return {
        forfeit: {
          forfeitedAt: databaseDate(inserted.forfeited_at).toISOString(),
          playerId: participant.player_id,
          reason: inserted.reason,
          roundId: input.roundId,
        },
        kind: 'forfeited',
      } as const;
    });
  }

  async startScheduledRound(input: {
    readonly consent: ConsentVersions;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<
    | {
        readonly eligibleParticipantCount: number;
        readonly kind: 'activated' | 'canceled';
        readonly roundId: string;
      }
    | { readonly kind: 'not-due' | 'not-found' | 'not-scheduled' }
  > {
    return this.database.transaction().execute(async (transaction) => {
      const round = await transaction
        .selectFrom('rounds')
        .selectAll()
        .where('id', '=', input.roundId)
        .forUpdate()
        .executeTakeFirst();
      if (round === undefined) return { kind: 'not-found' } as const;
      if (round.status !== 'scheduled') return { kind: 'not-scheduled' } as const;
      if (round.starts_at.getTime() > input.now.getTime()) return { kind: 'not-due' } as const;

      const participants = await transaction
        .selectFrom('round_participants')
        .innerJoin('players', 'players.id', 'round_participants.player_id')
        .leftJoin('round_forfeits', 'round_forfeits.participant_id', 'round_participants.id')
        .select(['round_forfeits.id as forfeit_id', 'round_participants.id', 'players.account_id'])
        .where('round_participants.round_id', '=', input.roundId)
        .forUpdate()
        .execute();
      const eligibleIds: string[] = [];
      for (const participant of participants) {
        if (participant.forfeit_id !== null) continue;
        const access = await this.getAccountAccessState(
          transaction,
          participant.account_id,
          input.consent,
        );
        if (
          access !== null &&
          access.accountStatus === 'active' &&
          access.adultEligible &&
          access.currentConsent
        ) {
          eligibleIds.push(participant.id);
        }
      }

      const ineligibleIds = participants
        .filter((participant) => participant.forfeit_id === null)
        .map((participant) => participant.id)
        .filter((participantId) => !eligibleIds.includes(participantId));
      if (ineligibleIds.length > 0) {
        await transaction
          .deleteFrom('round_participants')
          .where('id', 'in', ineligibleIds)
          .execute();
      }

      const canceled = eligibleIds.length < 2;
      const revision = Number(round.event_revision) + 1;
      await transaction
        .updateTable('rounds')
        .set({
          ended_at: canceled ? input.now : null,
          event_revision: revision,
          status: canceled ? 'canceled' : 'active',
        })
        .where('id', '=', input.roundId)
        .execute();
      await transaction
        .insertInto('round_events')
        .values({
          actor_participant_id: null,
          event_type: canceled ? 'round.canceled_insufficient_players' : 'round.started',
          infection_attempt_id: null,
          occurred_at: input.now,
          payload: { eligibleParticipantCount: eligibleIds.length },
          request_id: input.requestId,
          revision,
          round_id: input.roundId,
          subject_participant_id: null,
        })
        .execute();
      await this.insertAudit(transaction, {
        action: canceled ? 'round.canceled' : 'round.started',
        actorId: null,
        actorType: 'service',
        context: { eligibleParticipantCount: eligibleIds.length },
        now: input.now,
        outcome: 'accepted',
        requestId: input.requestId,
        subjectId: input.roundId,
        subjectType: 'round',
      });
      return {
        eligibleParticipantCount: eligibleIds.length,
        kind: canceled ? 'canceled' : 'activated',
        roundId: input.roundId,
      };
    });
  }

  private async ensureSessionDevice(
    transaction: Transaction<Database>,
    accountId: string,
    deviceId: string,
    now: Date,
  ): Promise<void> {
    const existing = await transaction
      .selectFrom('devices')
      .select(['account_id'])
      .where('id', '=', deviceId)
      .forUpdate()
      .executeTakeFirst();
    if (existing !== undefined) {
      if (existing.account_id !== accountId) throw new Error('Device belongs to another account');
      return;
    }

    const placeholder = Buffer.from(`unregistered:${deviceId}`, 'utf8');
    await transaction
      .insertInto('devices')
      .values({
        account_id: accountId,
        app_version: 'unregistered',
        id: deviceId,
        last_seen_at: now,
        locale: 'und',
        platform: 'ios',
        push_token_ciphertext: placeholder,
        push_token_hash: createHash('sha256').update(placeholder).digest(),
        revoked_at: null,
        time_zone: 'UTC',
      })
      .execute();
  }

  private async getAccountAccessState(
    executor: DatabaseExecutor,
    accountId: string,
    consent: ConsentVersions,
  ): Promise<AccountAccessState | null> {
    const [account, acceptedConsent, withdrawal, eligibility] = await Promise.all([
      executor
        .selectFrom('accounts')
        .select(['status'])
        .where('id', '=', accountId)
        .executeTakeFirst(),
      executor
        .selectFrom('account_consents')
        .select(['recorded_at'])
        .where('account_id', '=', accountId)
        .where('privacy_version', '=', consent.privacyVersion)
        .where('terms_version', '=', consent.termsVersion)
        .orderBy('recorded_at', 'desc')
        .executeTakeFirst(),
      executor
        .selectFrom('consent_withdrawals')
        .select(['withdrawn_at'])
        .where('account_id', '=', accountId)
        .orderBy('withdrawn_at', 'desc')
        .executeTakeFirst(),
      executor
        .selectFrom('adult_eligibility_decisions')
        .select(['status'])
        .where('account_id', '=', accountId)
        .orderBy('recorded_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst(),
    ]);
    if (account === undefined) return null;

    return {
      accountStatus: account.status,
      adultEligible: eligibility?.status === 'eligible',
      currentConsent:
        acceptedConsent !== undefined &&
        (withdrawal === undefined ||
          databaseDate(withdrawal.withdrawn_at).getTime() <
            databaseDate(acceptedConsent.recorded_at).getTime()),
    };
  }

  private async getAdultEligibilityStatus(
    executor: DatabaseExecutor,
    accountId: string,
  ): Promise<AdultEligibilityStatus> {
    const decision = await executor
      .selectFrom('adult_eligibility_decisions')
      .select(['status'])
      .where('account_id', '=', accountId)
      .orderBy('recorded_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();
    return decision?.status ?? 'unverified';
  }

  private async mapRoundSummary(
    executor: DatabaseExecutor,
    round: {
      readonly ended_at: Date | null;
      readonly id: string;
      readonly name: string;
      readonly starts_at: Date;
      readonly status: RoundStatus;
    },
  ): Promise<RoundSummaryView> {
    const participants = await executor
      .selectFrom('round_participants')
      .leftJoin('round_forfeits', 'round_forfeits.participant_id', 'round_participants.id')
      .select(['round_participants.state'])
      .where('round_id', '=', round.id)
      .where('round_forfeits.id', 'is', null)
      .execute();
    return {
      endedAt: round.ended_at?.toISOString() ?? null,
      id: round.id,
      name: round.name,
      participantCount: participants.length,
      startsAt: round.starts_at.toISOString(),
      status: round.status,
      survivorCount: participants.filter((participant) => participant.state === 'survivor').length,
      zombieCount: participants.filter(
        (participant) =>
          participant.state === 'zombie_active' || participant.state === 'zombie_incubating',
      ).length,
    };
  }

  private async mapParticipant(
    executor: DatabaseExecutor,
    participant: {
      readonly id: string;
      readonly immunity_ends_at: Date | null;
      readonly incubation_ends_at: Date | null;
      readonly joined_at: unknown;
      readonly player_id: string;
      readonly revision: number;
      readonly round_id: string;
      readonly state: ParticipantState;
    },
  ): Promise<ParticipantView> {
    const infection = await executor
      .selectFrom('infection_attempts')
      .select(['id'])
      .where('target_participant_id', '=', participant.id)
      .where('status', '=', 'pending')
      .executeTakeFirst();
    return {
      immunityEndsAt: participant.immunity_ends_at?.toISOString() ?? null,
      incubationEndsAt: participant.incubation_ends_at?.toISOString() ?? null,
      infectionAttemptId: infection?.id ?? null,
      joinedAt: databaseDate(participant.joined_at).toISOString(),
      playerId: participant.player_id,
      revision: Number(participant.revision),
      roundId: participant.round_id,
      state: participant.state,
    };
  }

  private async findParticipant(
    executor: DatabaseExecutor,
    roundId: string,
    playerId: string,
  ): Promise<ParticipantView | null> {
    const participant = await executor
      .selectFrom('round_participants')
      .selectAll()
      .where('round_id', '=', roundId)
      .where('player_id', '=', playerId)
      .executeTakeFirst();
    return participant === undefined ? null : this.mapParticipant(executor, participant);
  }

  private async insertJoinIdempotency(
    transaction: Transaction<Database>,
    input: {
      readonly accountId: string;
      readonly idempotencyKey: string;
      readonly now: Date;
      readonly roundId: string;
    },
    scope: string,
    requestHash: Uint8Array,
    participant: ParticipantView,
  ): Promise<void> {
    await transaction
      .insertInto('idempotency_records')
      .values({
        account_id: input.accountId,
        expires_at: new Date(input.now.getTime() + JOIN_IDEMPOTENCY_LIFETIME_MS),
        idempotency_key: input.idempotencyKey,
        request_hash: requestHash,
        response_body: { participantId: participant.playerId, roundId: input.roundId },
        response_status: 200,
        scope,
      })
      .execute();
  }

  private async nextRoundRevision(
    transaction: Transaction<Database>,
    roundId: string,
    _now: Date,
  ): Promise<number> {
    const round = await transaction
      .updateTable('rounds')
      .set({ event_revision: sql`event_revision + 1` })
      .where('id', '=', roundId)
      .returning(['event_revision'])
      .executeTakeFirstOrThrow();
    return Number(round.event_revision);
  }

  private async insertAudit(
    executor: DatabaseExecutor,
    input: {
      readonly action: string;
      readonly actorId: string | null;
      readonly actorType: 'account' | 'admin' | 'service';
      readonly context: Record<string, boolean | number | string | null>;
      readonly now: Date;
      readonly outcome: 'accepted' | 'failed' | 'rejected';
      readonly requestId: string | null;
      readonly subjectId: string | null;
      readonly subjectType: string;
    },
  ): Promise<void> {
    await executor
      .insertInto('security_audits')
      .values({
        action: input.action,
        actor_id: input.actorId,
        actor_type: input.actorType,
        outcome: input.outcome,
        redacted_context: input.context,
        request_id: input.requestId,
        subject_id: input.subjectId,
        subject_type: input.subjectType,
      })
      .execute();
  }
}

function mapAccount(
  account: {
    readonly created_at: unknown;
    readonly display_name: string;
    readonly email: string;
    readonly id: string;
    readonly status: AccountStatus;
  },
  adultEligibility: AdultEligibilityStatus,
): AccountView {
  return {
    adultEligibility,
    createdAt: databaseDate(account.created_at).toISOString(),
    displayName: account.display_name,
    email: account.email,
    id: account.id,
    status: account.status,
  };
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { readonly code?: unknown; readonly constraint?: unknown };
  return candidate.code === '23505' && candidate.constraint === constraint;
}

function inviteScope(roundId: string, inviteePlayerId: string): string {
  return `${inviteScopePrefix(roundId)}${inviteePlayerId}`;
}

function inviteScopePrefix(roundId: string): string {
  return `round-invite:${roundId}:`;
}

function joinScope(roundId: string): string {
  return `round-join:${roundId}`;
}

function hashJoinRequest(roundId: string, playerId: string, inviteCode: string): Uint8Array {
  return createHash('sha256')
    .update(`${roundId}\u0000${playerId}\u0000${inviteCode}`, 'utf8')
    .digest();
}

function hashGeneralInviteCode(inviteCode: string): Uint8Array {
  return createHash('sha256').update(inviteCode, 'utf8').digest();
}

function hashInviteRequest(roundId: string, inviteePlayerId: string, expiresAt: Date): Uint8Array {
  return createHash('sha256')
    .update(`${roundId}\u0000${inviteePlayerId}\u0000${expiresAt.toISOString()}`, 'utf8')
    .digest();
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && timingSafeEqual(left, right);
}

function readInviteMetadata(value: unknown): InviteMetadata | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (
    candidate.kind !== 'round-invite' ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.expiresAt !== 'string' ||
    typeof candidate.inviteePlayerId !== 'string' ||
    typeof candidate.inviteId !== 'string' ||
    typeof candidate.roundId !== 'string' ||
    !Number.isFinite(new Date(candidate.createdAt).getTime()) ||
    !Number.isFinite(new Date(candidate.expiresAt).getTime())
  ) {
    return null;
  }
  return {
    createdAt: candidate.createdAt,
    expiresAt: candidate.expiresAt,
    inviteePlayerId: candidate.inviteePlayerId,
    inviteId: candidate.inviteId,
    kind: 'round-invite',
    roundId: candidate.roundId,
  };
}

interface RoundCursor {
  readonly id: string;
  readonly startsAt: Date;
}

function encodeCursor(cursor: RoundCursor): string {
  return Buffer.from(
    JSON.stringify({ id: cursor.id, startsAt: cursor.startsAt.toISOString() }),
    'utf8',
  ).toString('base64url');
}

function decodeCursor(value: string): RoundCursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const candidate = parsed as Record<string, unknown>;
    if (typeof candidate.id !== 'string' || typeof candidate.startsAt !== 'string') return null;
    const startsAt = new Date(candidate.startsAt);
    if (!Number.isFinite(startsAt.getTime())) return null;
    return { id: candidate.id, startsAt };
  } catch {
    return null;
  }
}

function databaseDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  throw new TypeError('Database timestamp was not a valid instant');
}
