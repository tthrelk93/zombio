import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';
import type pg from 'pg';

import { createDatabase } from '../database';
import type { Database } from '../schema';

export interface StoredAdminPasskey {
  readonly accountId: string;
  readonly backedUp: boolean;
  readonly createdAt: string;
  readonly credentialId: Uint8Array;
  readonly deviceType: string;
  readonly id: string;
  readonly lastUsedAt: string | null;
  readonly name: string;
  readonly publicKey: Uint8Array;
  readonly signatureCounter: number;
  readonly transports: readonly string[];
}

export interface IssuedBootstrapSecret {
  readonly expiresAt: string;
  readonly id: string;
  readonly secret: string;
}

export class PostgresPasskeyRepository {
  constructor(private readonly database: Kysely<Database>) {}

  async issueBootstrapSecret(input: {
    readonly expiresAt: Date;
    readonly now: Date;
  }): Promise<IssuedBootstrapSecret> {
    const id = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    await this.database
      .insertInto('admin_bootstrap_secrets')
      .values({
        expires_at: input.expiresAt,
        id,
        secret_hash: hash(secret),
        used_at: null,
      })
      .execute();
    return { expiresAt: input.expiresAt.toISOString(), id, secret };
  }

  async consumeBootstrapSecret(secret: string, now: Date): Promise<boolean> {
    return this.database.transaction().execute(async (transaction) => {
      const row = await transaction
        .selectFrom('admin_bootstrap_secrets')
        .select(['id'])
        .where('secret_hash', '=', hash(secret))
        .where('expires_at', '>', now)
        .where('used_at', 'is', null)
        .forUpdate()
        .executeTakeFirst();
      if (row === undefined) return false;
      const updated = await transaction
        .updateTable('admin_bootstrap_secrets')
        .set({ used_at: now })
        .where('id', '=', row.id)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      return Number(updated.numUpdatedRows) === 1;
    });
  }

  async createChallenge(input: {
    readonly accountId: string;
    readonly challengeId: string;
    readonly expiresAt: Date;
    readonly now: Date;
    readonly purpose: 'authentication' | 'registration';
  }): Promise<void> {
    await this.database
      .insertInto('admin_passkey_challenges')
      .values({
        account_id: input.accountId,
        challenge_hash: hash(input.challengeId),
        expires_at: input.expiresAt,
        id: input.challengeId,
        purpose: input.purpose,
        used_at: null,
      })
      .execute();
  }

  async consumeChallenge(input: {
    readonly accountId: string;
    readonly challengeId: string;
    readonly now: Date;
    readonly purpose: 'authentication' | 'registration';
  }): Promise<boolean> {
    return this.database.transaction().execute(async (transaction) => {
      const challenge = await transaction
        .selectFrom('admin_passkey_challenges')
        .select(['id'])
        .where('id', '=', input.challengeId)
        .where('account_id', '=', input.accountId)
        .where('challenge_hash', '=', hash(input.challengeId))
        .where('purpose', '=', input.purpose)
        .where('expires_at', '>', input.now)
        .where('used_at', 'is', null)
        .forUpdate()
        .executeTakeFirst();
      if (challenge === undefined) return false;
      const updated = await transaction
        .updateTable('admin_passkey_challenges')
        .set({ used_at: input.now })
        .where('id', '=', challenge.id)
        .where('used_at', 'is', null)
        .executeTakeFirst();
      return Number(updated.numUpdatedRows) === 1;
    });
  }

  async countActivePasskeys(accountId: string): Promise<number> {
    const row = await this.database
      .selectFrom('admin_passkeys')
      .select(({ fn }) => fn.countAll<number>().as('count'))
      .where('account_id', '=', accountId)
      .where('revoked_at', 'is', null)
      .executeTakeFirstOrThrow();
    return Number(row.count);
  }

  async listActivePasskeys(accountId: string): Promise<readonly StoredAdminPasskey[]> {
    const rows = await this.database
      .selectFrom('admin_passkeys')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('revoked_at', 'is', null)
      .orderBy('created_at', 'asc')
      .execute();
    return rows.map(mapPasskey);
  }

  async findActivePasskey(
    accountId: string,
    credentialId: Uint8Array,
  ): Promise<StoredAdminPasskey | null> {
    const row = await this.database
      .selectFrom('admin_passkeys')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('credential_id', '=', credentialId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return row === undefined ? null : mapPasskey(row);
  }

  async createPasskey(input: {
    readonly accountId: string;
    readonly backedUp: boolean;
    readonly credentialId: Uint8Array;
    readonly deviceType: string;
    readonly name: string;
    readonly now: Date;
    readonly publicKey: Uint8Array;
    readonly signatureCounter: number;
    readonly transports: readonly string[];
  }): Promise<StoredAdminPasskey> {
    const row = await this.database
      .insertInto('admin_passkeys')
      .values({
        account_id: input.accountId,
        backed_up: input.backedUp,
        credential_id: input.credentialId,
        device_type: input.deviceType,
        last_used_at: null,
        name: input.name,
        public_key: input.publicKey,
        revoked_at: null,
        signature_counter: input.signatureCounter,
        transports: [...input.transports],
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return mapPasskey(row);
  }

  async markPasskeyUsed(input: {
    readonly id: string;
    readonly now: Date;
    readonly signatureCounter: number;
  }): Promise<boolean> {
    let query = this.database
      .updateTable('admin_passkeys')
      .set({ last_used_at: input.now, signature_counter: input.signatureCounter })
      .where('id', '=', input.id)
      .where('revoked_at', 'is', null);
    query =
      input.signatureCounter === 0
        ? query.where('signature_counter', '=', 0)
        : query.where('signature_counter', '<', input.signatureCounter);
    const updated = await query.executeTakeFirst();
    return Number(updated.numUpdatedRows) === 1;
  }
}

export function createPostgresPasskeyRepository(pool: pg.Pool): PostgresPasskeyRepository {
  return new PostgresPasskeyRepository(createDatabase(pool));
}

function hash(value: string): Uint8Array {
  return createHash('sha256').update(value, 'utf8').digest();
}

function mapPasskey(row: {
  readonly account_id: string;
  readonly backed_up: boolean;
  readonly created_at: unknown;
  readonly credential_id: Uint8Array;
  readonly device_type: string;
  readonly id: string;
  readonly last_used_at: Date | null;
  readonly name: string;
  readonly public_key: Uint8Array;
  readonly signature_counter: number;
  readonly transports: string[];
}): StoredAdminPasskey {
  return {
    accountId: row.account_id,
    backedUp: row.backed_up,
    createdAt: databaseDate(row.created_at).toISOString(),
    credentialId: row.credential_id,
    deviceType: row.device_type,
    id: row.id,
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    name: row.name,
    publicKey: row.public_key,
    signatureCounter: Number(row.signature_counter),
    transports: row.transports,
  };
}

function databaseDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  throw new TypeError('Database timestamp was not a valid instant');
}
