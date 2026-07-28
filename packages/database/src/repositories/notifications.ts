import type { Platform } from '@zombio/contracts';
import { sql, type Kysely } from 'kysely';

import type { Database } from '../schema';

type JsonPrimitive = boolean | null | number | string;
export type NotificationJson =
  JsonPrimitive | readonly NotificationJson[] | { readonly [key: string]: NotificationJson };

export interface RegisterDeviceTokenInput {
  readonly accountId: string;
  readonly deviceId: string;
  readonly platform: Platform;
  readonly tokenCiphertext: Uint8Array;
  readonly tokenHash: Uint8Array;
  readonly appVersion: string;
  readonly locale: string;
  readonly timeZone: string;
  readonly now: Date;
}

export interface EnqueueNotificationInput {
  readonly eventId: string;
  readonly deviceId: string;
  readonly notificationType: string;
  readonly payload: Readonly<Record<string, NotificationJson>>;
  readonly availableAt: Date;
  readonly expiresAt: Date;
}

export interface EnqueueNotificationResult {
  readonly outboxId: string;
  readonly enqueued: boolean;
}

export interface ClaimNotificationsInput {
  readonly now: Date;
  readonly staleBefore: Date;
  readonly limit: number;
}

export interface ClaimedNotification {
  readonly outboxId: string;
  readonly deviceId: string;
  readonly platform: Platform;
  readonly tokenCiphertext: Uint8Array;
  readonly notificationType: string;
  readonly payload: unknown;
  readonly expiresAt: Date;
  readonly attemptCount: number;
}

export type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'discarded';

export interface PendingNotificationReceipt {
  readonly outboxId: string;
  readonly deviceId: string;
  readonly providerMessageId: string;
  readonly attemptCount: number;
}

interface ClaimedNotificationRow {
  readonly outboxId: string;
  readonly deviceId: string;
  readonly platform: Platform;
  readonly tokenCiphertext: Uint8Array;
  readonly notificationType: string;
  readonly payload: unknown;
  readonly expiresAt: Date;
  readonly attemptCount: number;
}

interface CountRow {
  readonly count: number | string;
}

function assertPositiveLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError('Notification query limit must be a positive integer');
  }
}

function assertValidDate(value: Date, field: string): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new RangeError(`${field} must be a valid instant`);
  }
}

// The sealed schema composes Generated<ColumnType<...>> for generated timestamps.
// Kysely consequently exposes the nested ColumnType as the write type even though
// the PostgreSQL driver value is still a Date.
function generatedTimestamp(value: Date): never {
  return value as never;
}

export class PostgresNotificationRepository {
  constructor(private readonly database: Kysely<Database>) {}

  async hasActiveDeviceSession(accountId: string, deviceId: string, now: Date): Promise<boolean> {
    assertValidDate(now, 'now');
    const row = await this.database
      .selectFrom('auth_sessions as session')
      .innerJoin('accounts as account', 'account.id', 'session.account_id')
      .innerJoin('devices as device', 'device.id', 'session.device_id')
      .select('session.id')
      .where('session.account_id', '=', accountId)
      .where('session.device_id', '=', deviceId)
      .where('session.revoked_at', 'is', null)
      .where('session.expires_at', '>', now)
      .where('account.status', '=', 'active')
      .where('device.revoked_at', 'is', null)
      .executeTakeFirst();
    return row !== undefined;
  }

  async registerDeviceToken(input: RegisterDeviceTokenInput): Promise<void> {
    assertValidDate(input.now, 'now');
    if (input.tokenHash.byteLength !== 32) {
      throw new RangeError('Push token hash must be exactly 32 bytes');
    }
    if (input.tokenCiphertext.byteLength === 0) {
      throw new RangeError('Push token ciphertext cannot be empty');
    }

    await this.database.transaction().execute(async (transaction) => {
      await sql`select pg_advisory_xact_lock(hashtextextended(${input.deviceId}, 0))`.execute(
        transaction,
      );
      await transaction
        .deleteFrom('devices')
        .where('push_token_hash', '=', input.tokenHash)
        .where('id', '!=', input.deviceId)
        .execute();
      await transaction
        .insertInto('devices')
        .values({
          id: input.deviceId,
          account_id: input.accountId,
          platform: input.platform,
          push_token_ciphertext: input.tokenCiphertext,
          push_token_hash: input.tokenHash,
          app_version: input.appVersion,
          locale: input.locale,
          time_zone: input.timeZone,
          last_seen_at: input.now,
          revoked_at: null,
        })
        .onConflict((conflict) =>
          conflict.column('id').doUpdateSet({
            account_id: input.accountId,
            platform: input.platform,
            push_token_ciphertext: input.tokenCiphertext,
            push_token_hash: input.tokenHash,
            app_version: input.appVersion,
            locale: input.locale,
            time_zone: input.timeZone,
            last_seen_at: input.now,
            revoked_at: null,
          }),
        )
        .execute();
    });
  }

  async removeDeviceToken(accountId: string, deviceId: string): Promise<boolean> {
    const result = await this.database
      .deleteFrom('devices')
      .where('account_id', '=', accountId)
      .where('id', '=', deviceId)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  async removeDeviceTokenById(deviceId: string): Promise<boolean> {
    const result = await this.database
      .deleteFrom('devices')
      .where('id', '=', deviceId)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  async removeAccountTokens(accountId: string): Promise<number> {
    const result = await this.database
      .deleteFrom('devices')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  }

  async purgeTokensWithoutActiveSessions(now: Date): Promise<number> {
    assertValidDate(now, 'now');
    const result = await sql<CountRow>`
      with removed as (
        delete from devices as device
        where not exists (
          select 1
          from auth_sessions as session
          inner join accounts as account on account.id = session.account_id
          where session.device_id = device.id
            and session.account_id = device.account_id
            and session.revoked_at is null
            and session.expires_at > ${now}
            and account.status = 'active'
        )
        returning 1
      )
      select count(*)::integer as count from removed
    `.execute(this.database);
    return Number(result.rows[0]?.count ?? 0);
  }

  async enqueueUnique(input: EnqueueNotificationInput): Promise<EnqueueNotificationResult> {
    assertValidDate(input.availableAt, 'availableAt');
    assertValidDate(input.expiresAt, 'expiresAt');
    if (input.expiresAt.getTime() <= input.availableAt.getTime()) {
      throw new RangeError('Notification expiration must be after availability');
    }
    if (input.payload.notificationId !== input.eventId) {
      throw new TypeError('Notification event ID must match payload.notificationId');
    }

    return this.database.transaction().execute(async (transaction) => {
      const idempotencyKey = `${input.eventId}:${input.deviceId}`;
      await sql`select pg_advisory_xact_lock(hashtextextended(${idempotencyKey}, 0))`.execute(
        transaction,
      );
      const existing = await transaction
        .selectFrom('notification_outbox')
        .select('id')
        .where('device_id', '=', input.deviceId)
        .where(sql<string>`payload ->> 'notificationId'`, '=', input.eventId)
        .executeTakeFirst();
      if (existing !== undefined) {
        return { outboxId: existing.id, enqueued: false };
      }

      const inserted = await transaction
        .insertInto('notification_outbox')
        .values({
          device_id: input.deviceId,
          notification_type: input.notificationType,
          payload: input.payload as never,
          available_at: generatedTimestamp(input.availableAt),
          expires_at: input.expiresAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { outboxId: inserted.id, enqueued: true };
    });
  }

  async enqueueNearbyAlert(input: {
    readonly eventId: string;
    readonly recipientParticipantId: string;
    readonly roundId: string;
    readonly observedAt: Date;
    readonly expiresAt: Date;
  }): Promise<number> {
    assertValidDate(input.observedAt, 'observedAt');
    assertValidDate(input.expiresAt, 'expiresAt');
    if (input.expiresAt.getTime() <= input.observedAt.getTime()) {
      throw new RangeError('Nearby alert expiration must follow observation');
    }
    const devices = await this.database
      .selectFrom('round_participants as participant')
      .innerJoin('players as player', 'player.id', 'participant.player_id')
      .innerJoin('accounts as account', 'account.id', 'player.account_id')
      .innerJoin('devices as device', 'device.account_id', 'account.id')
      .select('device.id as device_id')
      .where('participant.id', '=', input.recipientParticipantId)
      .where('participant.round_id', '=', input.roundId)
      .where('account.status', '=', 'active')
      .where('device.revoked_at', 'is', null)
      .execute();
    let enqueued = 0;
    for (const device of devices) {
      const result = await this.enqueueUnique({
        eventId: input.eventId,
        deviceId: device.device_id,
        notificationType: 'proximity.nearby_zombie',
        payload: {
          version: 1,
          notificationId: input.eventId,
          roundId: input.roundId,
          type: 'proximity.nearby_zombie',
          observedAt: input.observedAt.toISOString(),
          expiresAt: input.expiresAt.toISOString(),
        },
        availableAt: input.observedAt,
        expiresAt: input.expiresAt,
      });
      if (result.enqueued) enqueued += 1;
    }
    return enqueued;
  }

  async claimReady(input: ClaimNotificationsInput): Promise<readonly ClaimedNotification[]> {
    assertValidDate(input.now, 'now');
    assertValidDate(input.staleBefore, 'staleBefore');
    assertPositiveLimit(input.limit);
    const result = await sql<ClaimedNotificationRow>`
      with candidates as (
        select outbox.id
        from notification_outbox as outbox
        inner join devices as device on device.id = outbox.device_id
        inner join accounts as account on account.id = device.account_id
        where outbox.available_at <= ${input.now}
          and outbox.expires_at > ${input.now}
          and (outbox.locked_at is null or outbox.locked_at <= ${input.staleBefore})
          and device.revoked_at is null
          and account.status = 'active'
          and exists (
            select 1 from auth_sessions as session
            where session.device_id = device.id
              and session.account_id = device.account_id
              and session.revoked_at is null
              and session.expires_at > ${input.now}
          )
          and not exists (
            select 1 from notification_deliveries as delivery
            where delivery.outbox_id = outbox.id and delivery.status = 'pending'
          )
        order by outbox.available_at, outbox.created_at
        for update of outbox skip locked
        limit ${input.limit}
      ), claimed as (
        update notification_outbox as outbox
        set locked_at = ${input.now}, attempt_count = outbox.attempt_count + 1
        from candidates
        where outbox.id = candidates.id
        returning outbox.*
      )
      select
        claimed.id as "outboxId",
        claimed.device_id as "deviceId",
        device.platform,
        device.push_token_ciphertext as "tokenCiphertext",
        claimed.notification_type as "notificationType",
        claimed.payload,
        claimed.expires_at as "expiresAt",
        claimed.attempt_count as "attemptCount"
      from claimed
      inner join devices as device on device.id = claimed.device_id
      order by claimed.available_at, claimed.created_at
    `.execute(this.database);
    return result.rows;
  }

  async recordAttempt(input: {
    readonly outboxId: string;
    readonly status: DeliveryStatus;
    readonly providerMessageId: string | null;
    readonly providerErrorCode: string | null;
    readonly attemptedAt: Date;
  }): Promise<void> {
    assertValidDate(input.attemptedAt, 'attemptedAt');
    await this.database
      .insertInto('notification_deliveries')
      .values({
        outbox_id: input.outboxId,
        status: input.status,
        provider_message_id: input.providerMessageId,
        provider_error_code: input.providerErrorCode,
        attempted_at: generatedTimestamp(input.attemptedAt),
      })
      .execute();
  }

  async reschedule(outboxId: string, availableAt: Date): Promise<void> {
    assertValidDate(availableAt, 'availableAt');
    await this.database
      .updateTable('notification_outbox')
      .set({ available_at: generatedTimestamp(availableAt), locked_at: null })
      .where('id', '=', outboxId)
      .execute();
  }

  async listPendingReceipts(limit: number): Promise<readonly PendingNotificationReceipt[]> {
    assertPositiveLimit(limit);
    return this.database
      .selectFrom('notification_deliveries as delivery')
      .innerJoin('notification_outbox as outbox', 'outbox.id', 'delivery.outbox_id')
      .select([
        'delivery.outbox_id as outboxId',
        'outbox.device_id as deviceId',
        'delivery.provider_message_id as providerMessageId',
        'outbox.attempt_count as attemptCount',
      ])
      .where('delivery.status', '=', 'pending')
      .where('delivery.provider_message_id', 'is not', null)
      .orderBy('delivery.attempted_at')
      .limit(limit)
      .$narrowType<{ providerMessageId: string }>()
      .execute();
  }

  async settleReceipt(input: {
    readonly outboxId: string;
    readonly providerMessageId: string;
    readonly status: Exclude<DeliveryStatus, 'pending'>;
    readonly providerErrorCode: string | null;
    readonly retryAt: Date | null;
  }): Promise<boolean> {
    if (input.retryAt !== null) {
      assertValidDate(input.retryAt, 'retryAt');
    }
    return this.database.transaction().execute(async (transaction) => {
      const updated = await transaction
        .updateTable('notification_deliveries')
        .set({ status: input.status, provider_error_code: input.providerErrorCode })
        .where('outbox_id', '=', input.outboxId)
        .where('provider_message_id', '=', input.providerMessageId)
        .where('status', '=', 'pending')
        .executeTakeFirst();
      if (updated.numUpdatedRows === 0n) {
        return false;
      }
      if (input.retryAt !== null) {
        await transaction
          .updateTable('notification_outbox')
          .set({ available_at: generatedTimestamp(input.retryAt), locked_at: null })
          .where('id', '=', input.outboxId)
          .execute();
      }
      return true;
    });
  }

  async discardExpired(now: Date): Promise<number> {
    assertValidDate(now, 'now');
    const result = await sql<CountRow>`
      with expired as (
        update notification_outbox as outbox
        set locked_at = ${now}
        where outbox.expires_at <= ${now}
          and outbox.locked_at is null
        returning outbox.id
      ), recorded as (
        insert into notification_deliveries (
          outbox_id, status, provider_message_id, provider_error_code, attempted_at
        )
        select id, 'discarded', null, 'Expired', ${now} from expired
        returning 1
      )
      select count(*)::integer as count from recorded
    `.execute(this.database);
    return Number(result.rows[0]?.count ?? 0);
  }
}
