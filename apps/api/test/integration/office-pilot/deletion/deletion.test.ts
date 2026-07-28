import { createHash } from 'node:crypto';

import { createDatabase, migrate } from '@zombio/database';
import { ManualClock } from '@zombio/test-support';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import pg from 'pg';
import { createClient, type RedisClientType } from 'redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DeletionService,
  InMemoryPublicDeletionRateLimiter,
} from '../../../../src/modules/deletion';
import { PostgresAccountLifecycleRepository } from '../../../../../../packages/database/src/repositories/account-lifecycle';
import { PostgresDeletionRetentionRepository } from '../../../../../../packages/database/src/repositories/deletion-retention';

const { Pool } = pg;
const NOW = new Date('2026-07-28T18:00:00.000Z');
const DEVICE_ID = '00000001-0000-4000-8000-000000000090';

let environment: RealServiceEnvironment | undefined;
let pool: InstanceType<typeof Pool> | undefined;
let redis: RedisClientType | undefined;

beforeAll(async () => {
  environment = await startRealServiceEnvironment();
  await migrate(environment.databaseUrl);
  pool = new Pool({ connectionString: environment.databaseUrl, max: 4 });
  redis = createClient({ url: environment.redisUrl });
  await redis.connect();
}, 180_000);

afterAll(async () => {
  await redis?.quit();
  await pool?.end();
  await environment?.stop();
}, 180_000);

describe('office-pilot consent and deletion runtime', () => {
  it('preserves login after location withdrawal and replays completed deletion', async () => {
    if (pool === undefined || redis === undefined)
      throw new Error('Real services were not started');
    const database = createDatabase(pool);
    const accounts = new PostgresAccountLifecycleRepository(database);
    const deletionStore = new PostgresDeletionRetentionRepository(database);
    const created = await accounts.createOfficePilotAccount({
      displayName: 'Pilot Player',
      eligibility: { attestedAt: NOW, policyVersion: 'adult-2026-07' },
      email: 'pilot-player@example.test',
      legalAcceptance: {
        acceptedAt: NOW.toISOString(),
        privacyVersion: 'privacy-2026-07',
        termsVersion: 'terms-2026-07',
      },
      locationConsent: null,
      now: NOW,
      passwordHash: 'argon2-test-hash',
      requestId: 'account-create-request',
    });
    expect(created.kind).toBe('created');
    if (created.kind !== 'created') throw new Error('Account creation failed');

    const credential = await accounts.findCredentialByEmail('pilot-player@example.test', {
      privacyVersion: 'privacy-2026-07',
      termsVersion: 'terms-2026-07',
    });
    expect(credential?.currentConsent).toBe(true);

    await accounts.setLocationConsent({
      acceptedAt: NOW,
      accountId: created.account.id,
      idempotencyKey: 'location-acceptance',
      now: new Date(NOW.getTime() + 1_000),
      privacyVersion: 'privacy-2026-07',
      requestId: 'location-acceptance-request',
    });
    await accounts.withdrawConsent({
      accountId: created.account.id,
      consent: 'location_processing',
      idempotencyKey: 'location-withdrawal',
      now: new Date(NOW.getTime() + 2_000),
      requestId: 'location-withdrawal-request',
    });
    expect(
      (
        await accounts.findCredentialByEmail('pilot-player@example.test', {
          privacyVersion: 'privacy-2026-07',
          termsVersion: 'terms-2026-07',
        })
      )?.currentConsent,
    ).toBe(true);

    const pushToken = createHash('sha256').update('push-token').digest();
    await database
      .insertInto('devices')
      .values({
        account_id: created.account.id,
        app_version: '0.2.0',
        id: DEVICE_ID,
        last_seen_at: NOW,
        locale: 'en-US',
        platform: 'ios',
        push_token_ciphertext: pushToken,
        push_token_hash: pushToken,
        revoked_at: null,
        time_zone: 'America/Los_Angeles',
      })
      .execute();
    const refreshTokenHash = createHash('sha256').update('refresh-token').digest();
    await database
      .insertInto('auth_sessions')
      .values({
        account_id: created.account.id,
        device_id: DEVICE_ID,
        expires_at: new Date(Date.now() + 60_000),
        last_used_at: null,
        refresh_token_hash: refreshTokenHash,
        revoked_at: null,
      })
      .execute();
    await expect(
      accounts.rotateRefreshSession({
        consent: {
          privacyVersion: 'privacy-2026-07',
          termsVersion: 'terms-2026-07',
        },
        currentTokenHash: refreshTokenHash,
        nextExpiresAt: new Date(Date.now() + 120_000),
        nextTokenHash: createHash('sha256').update('next-refresh-token').digest(),
        now: new Date(),
        requestId: 'refresh-after-location-withdrawal',
      }),
    ).resolves.toMatchObject({ kind: 'rotated' });
    await redis.set(`location:${created.account.id}`, 'transient-coordinate');

    let verificationUrl = '';
    const service = new DeletionService(
      {
        clock: new ManualClock(NOW),
        email: {
          async sendVerification(message) {
            verificationUrl = message.verificationUrl;
          },
        },
        locationStops: {
          deleteAccount: async (accountId) => {
            await redis!.del(`location:${accountId}`);
          },
        },
        rateLimiter: new InMemoryPublicDeletionRateLimiter(),
        store: deletionStore,
      },
      { publicBaseUrl: 'https://www.example.test' },
    );

    await expect(service.requestPublicDeletion('unknown@example.test')).resolves.toEqual({
      accepted: true,
    });
    await expect(service.requestPublicDeletion('pilot-player@example.test')).resolves.toEqual({
      accepted: true,
    });
    const token = new URLSearchParams(new URL(verificationUrl).hash.slice(1)).get('token');
    expect(token).not.toBeNull();
    if (token === null) throw new Error('Verification token was not sent');

    const storedTokens = await database
      .selectFrom('account_deletion_verification_tokens')
      .select(['token_hash'])
      .execute();
    expect(storedTokens).toHaveLength(1);
    expect(Buffer.from(storedTokens[0]!.token_hash).toString('utf8')).not.toContain(token);

    await expect(service.verifyPublicDeletion(token, 'public-delete-request')).resolves.toEqual({
      accepted: true,
      requestedAt: NOW.toISOString(),
    });
    expect(await redis.get(`location:${created.account.id}`)).toBeNull();
    const synchronousState = await database
      .selectFrom('accounts')
      .select(['status'])
      .where('id', '=', created.account.id)
      .executeTakeFirstOrThrow();
    expect(synchronousState.status).toBe('deletion_pending');
    expect(
      await database
        .selectFrom('auth_sessions')
        .select(['id'])
        .where('account_id', '=', created.account.id)
        .where('revoked_at', 'is', null)
        .execute(),
    ).toHaveLength(0);

    await expect(deletionStore.processDeletionBatch(NOW)).resolves.toBe(1);
    const deleted = await database
      .selectFrom('accounts')
      .select(['email', 'password_hash', 'status'])
      .where('id', '=', created.account.id)
      .executeTakeFirstOrThrow();
    expect(deleted).toMatchObject({
      email: `deleted+${created.account.id}@deleted.invalid`,
      password_hash: 'deleted-account-no-login',
      status: 'deleted',
    });

    await database
      .updateTable('accounts')
      .set({
        deleted_at: null,
        email: 'restored@example.test',
        password_hash: 'restored-password-hash',
        status: 'active',
      })
      .where('id', '=', created.account.id)
      .execute();
    await expect(deletionStore.replayCompletedDeletions(NOW)).resolves.toBe(1);
    expect(
      await database
        .selectFrom('accounts')
        .select(['email', 'status'])
        .where('id', '=', created.account.id)
        .executeTakeFirstOrThrow(),
    ).toMatchObject({ email: `deleted+${created.account.id}@deleted.invalid`, status: 'deleted' });

    const oldAuditAt = new Date(Date.now() - 31 * 24 * 60 * 60_000);
    await database
      .insertInto('security_audits')
      .values({
        action: 'retention.test',
        actor_id: null,
        actor_type: 'service',
        occurred_at: oldAuditAt,
        outcome: 'accepted',
        redacted_context: {},
        request_id: 'retention-test',
        subject_id: null,
        subject_type: 'retention',
      })
      .execute();
    await deletionStore.runMaintenance('security-audits', new Date());
    expect(
      await database
        .selectFrom('security_audits')
        .select(['id'])
        .where('action', '=', 'retention.test')
        .execute(),
    ).toHaveLength(0);
  }, 180_000);
});
