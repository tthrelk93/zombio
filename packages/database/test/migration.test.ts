import { readFile } from 'node:fs/promises';

import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrate, readMigrations } from '../src/migrate';

const { Pool } = pg;
const platformMigrationUrl = new URL('../migrations/0001_platform.sql', import.meta.url);

let services: RealServiceEnvironment | undefined;

function requireServices(): RealServiceEnvironment {
  if (services === undefined) throw new Error('The real-service environment did not start');
  return services;
}

beforeAll(async () => {
  services = await startRealServiceEnvironment();
}, 180_000);

afterAll(async () => {
  await services?.stop();
});

describe('platform migration', () => {
  it('keeps revision 6 immutable and defines its authoritative state tables', async () => {
    const sql = await readFile(platformMigrationUrl, 'utf8');
    for (const table of [
      'accounts',
      'adult_eligibility_decisions',
      'consent_withdrawals',
      'players',
      'rounds',
      'round_participants',
      'round_forfeits',
      'player_pair_blocks',
      'proximity_evidence',
      'infection_attempts',
      'round_events',
      'notification_outbox',
      'abuse_reports',
      'security_audits',
    ]) {
      expect(sql).toContain(`CREATE TABLE ${table}`);
    }
  });

  it('has no columns for precise device positions', async () => {
    const migrations = await readMigrations();
    const sql = migrations.map((migration) => migration.sql).join('\n');
    const definitions = sql.replace(/'(?:''|[^'])*'/gu, "''");
    expect(definitions).not.toMatch(/\b(latitude|longitude|coordinates?|geohash)\s+[a-z]/i);
    expect(sql).toContain('privacy_safe_jsonb');
    expect(sql).toContain('Raw device positions live in Redis');
  });

  it('makes authoritative audit streams append-only', async () => {
    const sql = await readFile(platformMigrationUrl, 'utf8');
    expect(sql).toContain('round_events_append_only');
    expect(sql).toContain('security_audits_append_only');
    expect(sql).toContain('purge_expired_security_audits');
    expect(sql).toContain("interval '30 days'");
    expect(sql).toContain('redacted_context');
  });

  it('applies every numbered migration to a blank database and is idempotent', async () => {
    const expected = (await readMigrations()).map(({ id }) => id);
    expect(expected).toEqual([
      '0001_platform',
      '0002_game_deadlines_outcomes',
      '0003_general_invitations',
      '0004_admin_passkeys',
      '0005_deletion_retention',
    ]);

    const first = await migrate(requireServices().databaseUrl);
    expect(first.appliedMigrationIds).toEqual(expected);
    expect(first.migrationId).toBe('0005_deletion_retention');

    const second = await migrate(requireServices().databaseUrl);
    expect(second).toMatchObject({
      applied: false,
      appliedMigrationIds: [],
      migrationId: '0005_deletion_retention',
    });
  });

  it('upgrades an existing revision-6 database without replaying 0001', async () => {
    const administration = new Pool({ connectionString: requireServices().databaseUrl, max: 1 });
    await administration.query('CREATE DATABASE zombio_revision_6');
    await administration.end();

    const revision6Url = new URL(requireServices().databaseUrl);
    revision6Url.pathname = '/zombio_revision_6';
    const revision6 = new Pool({ connectionString: revision6Url.toString(), max: 1 });
    const [platform] = await readMigrations();
    if (platform === undefined) throw new Error('The revision-6 migration is missing');
    try {
      await revision6.query(`
        CREATE TABLE schema_migrations (
          id text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
        )
      `);
      await revision6.query(platform.sql);
      await revision6.query('INSERT INTO schema_migrations (id) VALUES ($1)', [platform.id]);
    } finally {
      await revision6.end();
    }

    const result = await migrate(revision6Url.toString());
    expect(result.appliedMigrationIds).toEqual([
      '0002_game_deadlines_outcomes',
      '0003_general_invitations',
      '0004_admin_passkeys',
      '0005_deletion_retention',
    ]);

    const upgraded = new Pool({ connectionString: revision6Url.toString(), max: 1 });
    try {
      const tables = await upgraded.query<{ table_name: string }>(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
      `);
      const names = new Set(tables.rows.map(({ table_name }) => table_name));
      for (const table of [
        'general_round_invitations',
        'admin_passkeys',
        'account_deletion_verification_tokens',
        'maintenance_runs',
      ]) {
        expect(names.has(table)).toBe(true);
      }
      const applied = await upgraded.query<{ id: string }>(
        'SELECT id FROM schema_migrations ORDER BY id',
      );
      expect(applied.rows.map(({ id }) => id)).toHaveLength(5);
    } finally {
      await upgraded.end();
    }
  });
});
