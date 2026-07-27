import pg from 'pg';
import { createClient } from 'redis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrate } from '@zombio/database';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';

const { Pool } = pg;

const IDs = {
  accountA: '10000000-0000-4000-8000-000000000001',
  accountB: '10000000-0000-4000-8000-000000000002',
  playerA: '20000000-0000-4000-8000-000000000001',
  playerB: '20000000-0000-4000-8000-000000000002',
  round: '30000000-0000-4000-8000-000000000001',
  participant: '40000000-0000-4000-8000-000000000001',
  expiredAudit: '50000000-0000-4000-8000-000000000001',
  currentAudit: '50000000-0000-4000-8000-000000000002',
} as const;

let services: RealServiceEnvironment | undefined;
let pool: pg.Pool | undefined;

beforeAll(async () => {
  services = await startRealServiceEnvironment();
  await migrate(services.databaseUrl);
  pool = new Pool({ connectionString: services.databaseUrl, max: 2 });
});

afterAll(async () => {
  await pool?.end();
  await services?.stop();
});

describe('real PostgreSQL and Redis validation canary', () => {
  it('enforces scoped audit retention without deleting durable policy state', async () => {
    if (services === undefined || pool === undefined) {
      throw new Error('Real services were not started');
    }

    const redis = createClient({ url: services.redisUrl });
    await redis.connect();
    try {
      expect(await redis.ping()).toBe('PONG');
      await redis.set('validation:transient', 'alive', { EX: 30 });
      expect(await redis.get('validation:transient')).toBe('alive');
    } finally {
      await redis.quit();
    }

    const client = await pool.connect();
    try {
      await client.query(
        `INSERT INTO accounts (id, email, password_hash) VALUES
          ($1, 'alpha@example.test', 'not-a-real-password-hash'),
          ($2, 'bravo@example.test', 'not-a-real-password-hash')`,
        [IDs.accountA, IDs.accountB],
      );
      await client.query(
        `INSERT INTO account_consents
          (account_id, terms_version, privacy_version, location_processing_accepted_at)
         VALUES ($1, '2026-01', '2026-01', '2026-05-01T00:00:00.000Z')`,
        [IDs.accountA],
      );
      await client.query(
        `INSERT INTO adult_eligibility_decisions
          (account_id, status, policy_version, attested_at)
         VALUES ($1, 'eligible', '2026-01', '2026-05-01T00:00:00.000Z')`,
        [IDs.accountA],
      );
      await client.query(
        `INSERT INTO consent_withdrawals
          (account_id, consent, reason, idempotency_key, withdrawn_at)
         VALUES ($1, 'location_processing', 'player request', 'consent-withdrawal-0001',
                 '2026-05-02T00:00:00.000Z')`,
        [IDs.accountA],
      );
      await client.query(
        `INSERT INTO players (id, account_id, display_name) VALUES
          ($1, $2, 'Alpha'), ($3, $4, 'Bravo')`,
        [IDs.playerA, IDs.accountA, IDs.playerB, IDs.accountB],
      );
      await client.query(
        `INSERT INTO player_pair_blocks
          (blocker_player_id, blocked_player_id, idempotency_key)
         VALUES ($1, $2, 'safety-block-0001')`,
        [IDs.playerA, IDs.playerB],
      );
      await client.query(
        `INSERT INTO rounds (id, name, starts_at) VALUES
          ($1, 'Validation round', '2026-05-01T00:00:00.000Z')`,
        [IDs.round],
      );
      await client.query(
        `INSERT INTO round_participants (id, round_id, player_id) VALUES ($1, $2, $3)`,
        [IDs.participant, IDs.round, IDs.playerA],
      );
      await client.query(
        `INSERT INTO round_forfeits (participant_id, reason, idempotency_key)
         VALUES ($1, 'safety', 'forfeit-0001')`,
        [IDs.participant],
      );
      await client.query(
        `INSERT INTO security_audits
          (id, occurred_at, actor_type, action, subject_type, outcome, redacted_context)
         VALUES
          ($1, clock_timestamp() - interval '31 days', 'service', 'expired', 'validation', 'accepted',
           '{"detail":"redacted"}'),
          ($2, clock_timestamp() - interval '1 day', 'service', 'current', 'validation', 'accepted',
           '{"detail":"redacted"}')`,
        [IDs.expiredAudit, IDs.currentAudit],
      );

      await client.query('SET ROLE zombio_app');
      await expect(
        client.query(`UPDATE security_audits SET action = 'tampered' WHERE id = $1`, [
          IDs.currentAudit,
        ]),
      ).rejects.toThrow(/permission denied|append-only/i);
      await expect(
        client.query('DELETE FROM security_audits WHERE id = $1', [IDs.currentAudit]),
      ).rejects.toThrow(/permission denied|append-only/i);
      await client.query('RESET ROLE');

      await client.query('SET ROLE zombio_audit_retention');
      const purge = await client.query<{ deleted_count: string }>(
        'SELECT purge_expired_security_audits() AS deleted_count',
      );
      await client.query('RESET ROLE');
      expect(purge.rows[0]?.deleted_count).toBe('1');

      const auditRows = await client.query<{ id: string }>(
        'SELECT id FROM security_audits ORDER BY id',
      );
      expect(auditRows.rows).toEqual([{ id: IDs.currentAudit }]);

      const durableRows = await client.query<{
        adult_eligibility: string;
        consent_withdrawals: string;
        pair_blocks: string;
        forfeits: string;
      }>(`SELECT
        (SELECT count(*) FROM adult_eligibility_decisions) AS adult_eligibility,
        (SELECT count(*) FROM consent_withdrawals) AS consent_withdrawals,
        (SELECT count(*) FROM player_pair_blocks) AS pair_blocks,
        (SELECT count(*) FROM round_forfeits) AS forfeits`);
      expect(durableRows.rows[0]).toEqual({
        adult_eligibility: '1',
        consent_withdrawals: '1',
        pair_blocks: '1',
        forfeits: '1',
      });
    } finally {
      client.release();
    }
  });
});
