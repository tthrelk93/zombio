import type { MaintenanceCommand } from '@zombio/contracts';
import { RETENTION } from '@zombio/contracts';
import { sql, type Kysely, type Transaction } from 'kysely';

import type { Database } from '../schema';

export interface DeletionRequestReceipt {
  readonly accountId: string;
  readonly effectiveAt: Date;
  readonly requestedAt: Date;
}

export interface DeletionCompletionCounts {
  readonly adultEligibilityDecisions: number;
  readonly authSessions: number;
  readonly consentWithdrawals: number;
  readonly devices: number;
  readonly idempotencyRecords: number;
  readonly locationRecords: number;
  readonly playerBlocks: number;
  readonly verificationTokens: number;
}

export interface DeletionMaintenanceResult {
  readonly affectedCounts: Readonly<Record<string, number>>;
  readonly command: MaintenanceCommand;
}

export class PostgresDeletionRetentionRepository {
  constructor(private readonly database: Kysely<Database>) {}

  async createPublicDeletionVerification(input: {
    readonly expiresAt: Date;
    readonly normalizedEmail: string;
    readonly now: Date;
    readonly tokenHash: Uint8Array;
  }): Promise<{ readonly accountId: string; readonly email: string } | null> {
    return this.database.transaction().execute(async (transaction) => {
      const account = await transaction
        .selectFrom('accounts')
        .select(['email', 'id', 'status'])
        .where('email', '=', input.normalizedEmail)
        .forUpdate()
        .executeTakeFirst();
      if (account === undefined || account.status !== 'active') return null;

      await transaction
        .deleteFrom('account_deletion_verification_tokens')
        .where('account_id', '=', account.id)
        .where((expressions) =>
          expressions.or([
            expressions('expires_at', '<=', input.now),
            expressions('used_at', 'is not', null),
          ]),
        )
        .execute();
      await sql`
        INSERT INTO account_deletion_verification_tokens
          (account_id, token_hash, expires_at, used_at, created_at)
        VALUES
          (${account.id}, ${input.tokenHash}, ${input.expiresAt}, NULL, ${input.now})
      `.execute(transaction);
      return { accountId: account.id, email: account.email };
    });
  }

  async completePublicDeletion(input: {
    readonly now: Date;
    readonly requestId: string;
    readonly tokenHash: Uint8Array;
  }): Promise<DeletionRequestReceipt | null> {
    return this.database.transaction().execute(async (transaction) => {
      const token = await transaction
        .selectFrom('account_deletion_verification_tokens')
        .innerJoin('accounts', 'accounts.id', 'account_deletion_verification_tokens.account_id')
        .select([
          'account_deletion_verification_tokens.account_id',
          'account_deletion_verification_tokens.expires_at',
          'account_deletion_verification_tokens.id',
          'account_deletion_verification_tokens.used_at',
          'accounts.status',
        ])
        .where('account_deletion_verification_tokens.token_hash', '=', input.tokenHash)
        .forUpdate()
        .executeTakeFirst();
      if (
        token === undefined ||
        token.used_at !== null ||
        token.expires_at.getTime() <= input.now.getTime() ||
        token.status !== 'active'
      ) {
        return null;
      }

      await transaction
        .updateTable('account_deletion_verification_tokens')
        .set({ used_at: input.now })
        .where('id', '=', token.id)
        .execute();
      return this.requestDeletion(transaction, {
        accountId: token.account_id,
        now: input.now,
        requestId: input.requestId,
        source: 'public_verified',
      });
    });
  }

  async requestAuthenticatedDeletion(input: {
    readonly accountId: string;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<DeletionRequestReceipt | null> {
    return this.database
      .transaction()
      .execute((transaction) =>
        this.requestDeletion(transaction, { ...input, source: 'authenticated' }),
      );
  }

  async processDeletionBatch(now: Date, limit = 25): Promise<number> {
    assertBatchLimit(limit);
    let completed = 0;
    for (let index = 0; index < limit; index += 1) {
      const processed = await this.database.transaction().execute(async (transaction) => {
        const request = await transaction
          .selectFrom('account_deletion_requests')
          .select(['account_id', 'id'])
          .where('canceled_at', 'is', null)
          .where('completed_at', 'is', null)
          .where('effective_at', '<=', now)
          .orderBy('requested_at', 'asc')
          .forUpdate()
          .skipLocked()
          .executeTakeFirst();
        if (request === undefined) return false;
        await this.applyCompletedDeletion(transaction, request.account_id, request.id, now);
        return true;
      });
      if (!processed) break;
      completed += 1;
    }
    return completed;
  }

  async replayCompletedDeletions(now: Date, limit = 100): Promise<number> {
    assertBatchLimit(limit);
    const requests = await this.database
      .selectFrom('account_deletion_requests')
      .select(['account_id', 'id'])
      .where('completed_at', 'is not', null)
      .orderBy('completed_at', 'asc')
      .limit(limit)
      .execute();
    for (const request of requests) {
      await this.database
        .transaction()
        .execute((transaction) =>
          this.applyCompletedDeletion(transaction, request.account_id, request.id, now),
        );
    }
    return requests.length;
  }

  async runMaintenance(command: MaintenanceCommand, now: Date): Promise<DeletionMaintenanceResult> {
    const run = await this.database
      .insertInto('maintenance_runs')
      .values({
        affected_counts: {},
        command,
        completed_at: null,
        failure_code: null,
        outcome: 'running',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    try {
      const affectedCounts = await this.executeMaintenanceCommand(command, now);
      await this.database
        .updateTable('maintenance_runs')
        .set({
          affected_counts: affectedCounts,
          completed_at: now,
          failure_code: null,
          outcome: 'completed',
        })
        .where('id', '=', run.id)
        .execute();
      return { affectedCounts, command };
    } catch (error) {
      await this.database
        .updateTable('maintenance_runs')
        .set({
          affected_counts: {},
          completed_at: now,
          failure_code: 'MAINTENANCE_COMMAND_FAILED',
          outcome: 'failed',
        })
        .where('id', '=', run.id)
        .execute();
      throw error;
    }
  }

  private async requestDeletion(
    transaction: Transaction<Database>,
    input: {
      readonly accountId: string;
      readonly now: Date;
      readonly requestId: string;
      readonly source: 'authenticated' | 'public_verified';
    },
  ): Promise<DeletionRequestReceipt | null> {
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
        accountId: input.accountId,
        effectiveAt: databaseDate(existing.effective_at),
        requestedAt: databaseDate(existing.requested_at),
      };
    }

    const inserted = await sql<{ effective_at: Date; requested_at: Date }>`
      INSERT INTO account_deletion_requests
        (account_id, requested_at, effective_at, canceled_at, completed_at, source)
      VALUES
        (
          ${input.accountId},
          ${input.now},
          ${input.now},
          NULL,
          NULL,
          CAST(${input.source} AS deletion_request_source)
        )
      RETURNING effective_at, requested_at
    `.execute(transaction);
    const deletion = inserted.rows[0];
    if (deletion === undefined) throw new Error('Deletion request insertion returned no row');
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
    await transaction
      .insertInto('security_audits')
      .values({
        action: 'account.deletion_requested',
        actor_id: input.accountId,
        actor_type: input.source === 'authenticated' ? 'account' : 'public_verification',
        outcome: 'accepted',
        redacted_context: { source: input.source },
        request_id: input.requestId,
        subject_id: input.accountId,
        subject_type: 'account',
      })
      .execute();
    return {
      accountId: input.accountId,
      effectiveAt: databaseDate(deletion.effective_at),
      requestedAt: databaseDate(deletion.requested_at),
    };
  }

  private async applyCompletedDeletion(
    transaction: Transaction<Database>,
    accountId: string,
    requestId: string,
    now: Date,
  ): Promise<void> {
    const request = await transaction
      .selectFrom('account_deletion_requests')
      .select(['completed_at'])
      .where('id', '=', requestId)
      .executeTakeFirstOrThrow();
    const player = await transaction
      .selectFrom('players')
      .select(['id'])
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    const playerId = player?.id;

    const authSessions = await transaction
      .deleteFrom('auth_sessions')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    const devices = await transaction
      .deleteFrom('devices')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    const verificationTokens = await transaction
      .deleteFrom('account_deletion_verification_tokens')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    const idempotencyRecords = await transaction
      .deleteFrom('idempotency_records')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    const adultEligibilityDecisions = await transaction
      .deleteFrom('adult_eligibility_decisions')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    const consentWithdrawals = await transaction
      .deleteFrom('consent_withdrawals')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    await transaction
      .deleteFrom('admin_passkey_challenges')
      .where('account_id', '=', accountId)
      .execute();
    await transaction.deleteFrom('admin_passkeys').where('account_id', '=', accountId).execute();
    await transaction
      .deleteFrom('general_round_invitations')
      .where('created_by_account_id', '=', accountId)
      .execute();

    let playerBlocks = 0;
    if (playerId !== undefined) {
      const blocks = await transaction
        .deleteFrom('player_pair_blocks')
        .where((expressions) =>
          expressions.or([
            expressions('blocker_player_id', '=', playerId),
            expressions('blocked_player_id', '=', playerId),
          ]),
        )
        .executeTakeFirst();
      playerBlocks = Number(blocks.numDeletedRows);
      await transaction
        .updateTable('abuse_reports')
        .set({ description: '[deleted account report retained for safety]' })
        .where((expressions) =>
          expressions.or([
            expressions('reporter_player_id', '=', playerId),
            expressions('reported_player_id', '=', playerId),
          ]),
        )
        .execute();
      await transaction
        .updateTable('players')
        .set({ display_name: 'Deleted player' })
        .where('id', '=', playerId)
        .execute();
    }

    await transaction
      .updateTable('accounts')
      .set({
        deleted_at: now,
        email: `deleted+${accountId}@deleted.invalid`,
        password_hash: 'deleted-account-no-login',
        status: 'deleted',
      })
      .where('id', '=', accountId)
      .execute();

    const counts: DeletionCompletionCounts & Record<string, number> = {
      adultEligibilityDecisions: Number(adultEligibilityDecisions.numDeletedRows),
      authSessions: Number(authSessions.numDeletedRows),
      consentWithdrawals: Number(consentWithdrawals.numDeletedRows),
      devices: Number(devices.numDeletedRows),
      idempotencyRecords: Number(idempotencyRecords.numDeletedRows),
      locationRecords: 0,
      playerBlocks,
      verificationTokens: Number(verificationTokens.numDeletedRows),
    };
    const update = transaction
      .updateTable('account_deletion_requests')
      .set({ attempt_count: sql`attempt_count + 1`, last_attempt_at: now });
    await (
      request.completed_at === null
        ? update.set({ completed_at: now, completion_counts: counts })
        : update
    )
      .where('id', '=', requestId)
      .execute();
  }

  private async executeMaintenanceCommand(
    command: MaintenanceCommand,
    now: Date,
  ): Promise<Record<string, number>> {
    switch (command) {
      case 'deletions':
        return { completed: await this.processDeletionBatch(now) };
      case 'sessions': {
        const cutoff = new Date(now.getTime() - RETENTION.refreshSessionMs);
        const result = await this.database
          .deleteFrom('auth_sessions')
          .where((expressions) =>
            expressions.or([
              expressions('expires_at', '<=', now),
              expressions('revoked_at', '<=', cutoff),
            ]),
          )
          .executeTakeFirst();
        return { deleted: Number(result.numDeletedRows) };
      }
      case 'idempotency-records': {
        const result = await this.database
          .deleteFrom('idempotency_records')
          .where('expires_at', '<=', now)
          .executeTakeFirst();
        return { deleted: Number(result.numDeletedRows) };
      }
      case 'notifications': {
        const cutoff = new Date(now.getTime() - RETENTION.pushDeliveryRecordMs);
        const result = await this.database
          .deleteFrom('notification_outbox')
          .where((expressions) =>
            expressions.or([
              expressions('expires_at', '<=', now),
              sql<boolean>`created_at <= ${cutoff}`,
            ]),
          )
          .executeTakeFirst();
        return { deleted: Number(result.numDeletedRows) };
      }
      case 'deletion-receipts': {
        const cutoff = new Date(now.getTime() - RETENTION.completedDeletionReceiptMs);
        const expired = await this.database
          .selectFrom('account_deletion_requests')
          .select(['account_id', 'id'])
          .where('completed_at', '<=', cutoff)
          .execute();
        if (expired.length === 0) return { deleted: 0 };
        const accountIds = expired.map(({ account_id: accountId }) => accountId);
        await this.database
          .deleteFrom('account_consents')
          .where('account_id', 'in', accountIds)
          .execute();
        const result = await this.database
          .deleteFrom('account_deletion_requests')
          .where(
            'id',
            'in',
            expired.map(({ id }) => id),
          )
          .executeTakeFirst();
        return { deleted: Number(result.numDeletedRows) };
      }
      case 'round-records': {
        const cutoff = new Date(now.getTime() - RETENTION.roundEventMs);
        const result = await this.database
          .deleteFrom('rounds')
          .where('ended_at', '<=', cutoff)
          .executeTakeFirst();
        return { deleted: Number(result.numDeletedRows) };
      }
      case 'abuse-reports': {
        const cutoff = new Date(now.getTime() - RETENTION.abuseReportMs);
        const result = await this.database
          .deleteFrom('abuse_reports')
          .where(sql<boolean>`created_at <= ${cutoff}`)
          .executeTakeFirst();
        return { deleted: Number(result.numDeletedRows) };
      }
      case 'security-audits': {
        const result = await sql<{ deleted_count: string | number }>`
          SELECT purge_expired_security_audits() AS deleted_count
        `.execute(this.database);
        return { deleted: Number(result.rows[0]?.deleted_count ?? 0) };
      }
    }
  }
}

export function createPostgresDeletionRetentionRepository(
  database: Kysely<Database>,
): PostgresDeletionRetentionRepository {
  return new PostgresDeletionRetentionRepository(database);
}

function assertBatchLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
    throw new RangeError('Deletion batch limits must be integers between 1 and 1000');
  }
}

function databaseDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}
