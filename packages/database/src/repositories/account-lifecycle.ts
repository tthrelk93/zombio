import { createHash } from 'node:crypto';

import { RETENTION, type AccountStatus, type AdultEligibilityStatus } from '@zombio/contracts';
import { sql, type Kysely, type Transaction } from 'kysely';

import type { Database } from '../schema';
import { IdentityRoundsRepository, type ConsentVersions } from './identity-rounds';

type DatabaseExecutor = Kysely<Database> | Transaction<Database>;

export interface OfficePilotAccountView {
  readonly adultEligibility: AdultEligibilityStatus;
  readonly createdAt: string;
  readonly displayName: string;
  readonly email: string;
  readonly id: string;
  readonly status: AccountStatus;
}

export interface OfficePilotAccountCreationInput {
  readonly displayName: string;
  readonly eligibility: {
    readonly attestedAt: Date;
    readonly policyVersion: string;
  };
  readonly email: string;
  readonly legalAcceptance: {
    readonly acceptedAt: string;
    readonly privacyVersion: string;
    readonly termsVersion: string;
  };
  readonly locationConsent: { readonly acceptedAt: string } | null;
  readonly now: Date;
  readonly passwordHash: string;
  readonly requestId: string;
}

interface LegalAccessState {
  readonly accountStatus: AccountStatus;
  readonly adultEligible: boolean;
  readonly currentConsent: boolean;
}

/**
 * Office-pilot account behavior layered over the original identity/round repository.
 *
 * The foundation schema predates optional location consent and keeps a non-null
 * location timestamp. A location-only withdrawal is the explicit declined state.
 * Setting location consent moves the current consent record forward so existing
 * ingress checks see a fresh affirmative action. Authentication deliberately
 * ignores location-only withdrawals.
 */
export class PostgresAccountLifecycleRepository extends IdentityRoundsRepository {
  constructor(private readonly lifecycleDatabase: Kysely<Database>) {
    super(lifecycleDatabase);
  }

  async createOfficePilotAccount(
    input: OfficePilotAccountCreationInput,
  ): Promise<
    | { readonly account: OfficePilotAccountView; readonly kind: 'created' }
    | { readonly kind: 'email-conflict' }
  > {
    try {
      const account = await this.lifecycleDatabase.transaction().execute(async (transaction) => {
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
          .values({ account_id: inserted.id, display_name: input.displayName })
          .returning(['display_name'])
          .executeTakeFirstOrThrow();

        const consent = await transaction
          .insertInto('account_consents')
          .values({
            account_id: inserted.id,
            location_processing_accepted_at:
              input.locationConsent?.acceptedAt ?? input.legalAcceptance.acceptedAt,
            privacy_version: input.legalAcceptance.privacyVersion,
            terms_version: input.legalAcceptance.termsVersion,
          })
          .returning(['recorded_at'])
          .executeTakeFirstOrThrow();
        if (input.locationConsent === null) {
          await transaction
            .insertInto('consent_withdrawals')
            .values({
              account_id: inserted.id,
              consent: 'location_processing',
              idempotency_key: `registration-location-declined:${input.requestId}`,
              reason: 'Location processing was not accepted during account creation',
              withdrawn_at: databaseDate(consent.recorded_at),
            })
            .execute();
        }
        await transaction
          .insertInto('adult_eligibility_decisions')
          .values({
            account_id: inserted.id,
            attested_at: input.eligibility.attestedAt,
            policy_version: input.eligibility.policyVersion,
            status: 'eligible',
          })
          .execute();
        await this.recordAudit(transaction, {
          action: 'account.created',
          actorId: inserted.id,
          context: {
            locationConsent: input.locationConsent === null ? 'declined' : 'accepted',
            privacyVersion: input.legalAcceptance.privacyVersion,
            termsVersion: input.legalAcceptance.termsVersion,
          },
          now: input.now,
          requestId: input.requestId,
          subjectId: inserted.id,
        });

        return {
          adultEligibility: 'eligible',
          createdAt: databaseDate(inserted.created_at).toISOString(),
          displayName: player.display_name,
          email: inserted.email,
          id: inserted.id,
          status: inserted.status,
        } satisfies OfficePilotAccountView;
      });
      return { account, kind: 'created' };
    } catch (error) {
      if (isUniqueViolation(error, 'accounts_email_key')) return { kind: 'email-conflict' };
      throw error;
    }
  }

  async setLocationConsent(input: {
    readonly acceptedAt: Date;
    readonly accountId: string;
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly privacyVersion: string;
    readonly requestId: string;
  }): Promise<
    | { readonly kind: 'accepted'; readonly recordedAt: Date }
    | { readonly kind: 'idempotency-conflict' | 'not-found' | 'privacy-version-mismatch' }
  > {
    return this.lifecycleDatabase.transaction().execute(async (transaction) => {
      const requestHash = createHash('sha256')
        .update(`${input.acceptedAt.toISOString()}\0${input.privacyVersion}`, 'utf8')
        .digest();
      const previous = await transaction
        .selectFrom('idempotency_records')
        .select(['request_hash', 'response_body'])
        .where('account_id', '=', input.accountId)
        .where('scope', '=', 'account.location-consent')
        .where('idempotency_key', '=', input.idempotencyKey)
        .forUpdate()
        .executeTakeFirst();
      if (previous !== undefined) {
        if (!Buffer.from(previous.request_hash).equals(requestHash)) {
          return { kind: 'idempotency-conflict' } as const;
        }
        const recordedAt = readRecordedAt(previous.response_body);
        return recordedAt === null
          ? ({ kind: 'idempotency-conflict' } as const)
          : ({ kind: 'accepted', recordedAt } as const);
      }

      const account = await transaction
        .selectFrom('accounts')
        .select(['id', 'status'])
        .where('id', '=', input.accountId)
        .forUpdate()
        .executeTakeFirst();
      if (account === undefined || account.status !== 'active') return { kind: 'not-found' };
      const consent = await transaction
        .selectFrom('account_consents')
        .select(['id', 'privacy_version'])
        .where('account_id', '=', input.accountId)
        .orderBy('recorded_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst();
      if (consent === undefined || consent.privacy_version !== input.privacyVersion) {
        return { kind: 'privacy-version-mismatch' };
      }

      await sql`
        UPDATE account_consents
           SET location_processing_accepted_at = ${input.acceptedAt},
               recorded_at = ${input.now}
         WHERE id = ${consent.id}
      `.execute(transaction);
      await transaction
        .insertInto('idempotency_records')
        .values({
          account_id: input.accountId,
          expires_at: new Date(input.now.getTime() + RETENTION.idempotencyRecordMs),
          idempotency_key: input.idempotencyKey,
          request_hash: requestHash,
          response_body: { recordedAt: input.now.toISOString(), status: 'accepted' },
          response_status: 200,
          scope: 'account.location-consent',
        })
        .execute();
      await this.recordAudit(transaction, {
        action: 'consent.location_accepted',
        actorId: input.accountId,
        context: { privacyVersion: input.privacyVersion },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.accountId,
      });
      return { kind: 'accepted', recordedAt: input.now };
    });
  }

  override async withdrawConsent(input: {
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
    return this.lifecycleDatabase.transaction().execute(async (transaction) => {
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
      if (input.consent !== 'location_processing') {
        await transaction
          .updateTable('auth_sessions')
          .set({ revoked_at: input.now })
          .where('account_id', '=', input.accountId)
          .where('revoked_at', 'is', null)
          .execute();
      }
      await this.recordAudit(transaction, {
        action: 'consent.withdrawn',
        actorId: input.accountId,
        context: { consent: input.consent },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.accountId,
      });
      return {
        consent: withdrawal.consent,
        kind: 'withdrawn',
        withdrawnAt: databaseDate(withdrawal.withdrawn_at),
      };
    });
  }

  override async findCredentialByEmail(normalizedEmail: string, consent: ConsentVersions) {
    const account = await this.lifecycleDatabase
      .selectFrom('accounts')
      .innerJoin('players', 'players.account_id', 'accounts.id')
      .select(['accounts.id as account_id', 'accounts.password_hash', 'players.id as player_id'])
      .where('accounts.email', '=', normalizedEmail)
      .executeTakeFirst();
    if (account === undefined) return null;
    const access = await this.getLegalAccessState(account.account_id, consent);
    if (access === null) return null;
    return {
      ...access,
      accountId: account.account_id,
      passwordHash: account.password_hash,
      playerId: account.player_id,
    };
  }

  override async getSessionPrincipal(input: {
    readonly accountId: string;
    readonly consent: ConsentVersions;
    readonly now: Date;
    readonly sessionId: string;
  }) {
    const session = await this.lifecycleDatabase
      .selectFrom('auth_sessions')
      .innerJoin('players', 'players.account_id', 'auth_sessions.account_id')
      .select(['players.id as player_id'])
      .where('auth_sessions.id', '=', input.sessionId)
      .where('auth_sessions.account_id', '=', input.accountId)
      .where('auth_sessions.revoked_at', 'is', null)
      .where('auth_sessions.expires_at', '>', input.now)
      .executeTakeFirst();
    if (session === undefined) return null;
    const access = await this.getLegalAccessState(input.accountId, input.consent);
    return access === null
      ? null
      : {
          ...access,
          accountId: input.accountId,
          playerId: session.player_id,
          sessionId: input.sessionId,
        };
  }

  override async rotateRefreshSession(input: {
    readonly consent: ConsentVersions;
    readonly currentTokenHash: Uint8Array;
    readonly nextExpiresAt: Date;
    readonly nextTokenHash: Uint8Array;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<
    | {
        readonly kind: 'rotated';
        readonly session: {
          readonly accountId: string;
          readonly deviceId: string;
          readonly playerId: string;
          readonly sessionId: string;
        };
      }
    | { readonly kind: 'expired' | 'invalid' | 'reused' }
  > {
    return this.lifecycleDatabase.transaction().execute(async (transaction) => {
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

      const access = await this.getLegalAccessState(current.account_id, input.consent);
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
        return { kind: 'invalid' };
      }
      if (current.revoked_at !== null) {
        await transaction
          .updateTable('auth_sessions')
          .set({ revoked_at: input.now })
          .where('account_id', '=', current.account_id)
          .where('revoked_at', 'is', null)
          .execute();
        return { kind: 'reused' };
      }
      if (current.expires_at.getTime() <= input.now.getTime()) {
        await transaction
          .updateTable('auth_sessions')
          .set({ revoked_at: input.now })
          .where('id', '=', current.id)
          .execute();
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

  private async getLegalAccessState(
    accountId: string,
    consent: ConsentVersions,
  ): Promise<LegalAccessState | null> {
    const [account, acceptedConsent, withdrawal, eligibility] = await Promise.all([
      this.lifecycleDatabase
        .selectFrom('accounts')
        .select(['status'])
        .where('id', '=', accountId)
        .executeTakeFirst(),
      this.lifecycleDatabase
        .selectFrom('account_consents')
        .select(['recorded_at'])
        .where('account_id', '=', accountId)
        .where('privacy_version', '=', consent.privacyVersion)
        .where('terms_version', '=', consent.termsVersion)
        .orderBy('recorded_at', 'desc')
        .executeTakeFirst(),
      this.lifecycleDatabase
        .selectFrom('consent_withdrawals')
        .select(['withdrawn_at'])
        .where('account_id', '=', accountId)
        .where('consent', 'in', ['privacy', 'terms'])
        .orderBy('withdrawn_at', 'desc')
        .executeTakeFirst(),
      this.lifecycleDatabase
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

  private async recordAudit(
    executor: DatabaseExecutor,
    input: {
      readonly action: string;
      readonly actorId: string;
      readonly context: Record<string, string>;
      readonly now: Date;
      readonly requestId: string;
      readonly subjectId: string;
    },
  ): Promise<void> {
    await executor
      .insertInto('security_audits')
      .values({
        action: input.action,
        actor_id: input.actorId,
        actor_type: 'account',
        outcome: 'accepted',
        redacted_context: input.context,
        request_id: input.requestId,
        subject_id: input.subjectId,
        subject_type: 'account',
      })
      .execute();
  }
}

export function createPostgresAccountLifecycleRepository(
  database: Kysely<Database>,
): PostgresAccountLifecycleRepository {
  return new PostgresAccountLifecycleRepository(database);
}

function databaseDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505' &&
    'constraint' in error &&
    error.constraint === constraint
  );
}

function readRecordedAt(value: unknown): Date | null {
  if (typeof value !== 'object' || value === null || !('recordedAt' in value)) return null;
  const recordedAt = (value as { readonly recordedAt: unknown }).recordedAt;
  if (typeof recordedAt !== 'string') return null;
  const parsed = new Date(recordedAt);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}
