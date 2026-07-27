import { readFile } from 'node:fs/promises';

import pg from 'pg';

const { Pool } = pg;
const MIGRATION_ID = '0001_platform';
const MIGRATION_URL = new URL('../migrations/0001_platform.sql', import.meta.url);
const ADVISORY_LOCK_ID = 9_016_144_001;

export interface MigrationResult {
  readonly applied: boolean;
  readonly migrationId: string;
}

export async function migrate(databaseUrl: string): Promise<MigrationResult> {
  const sql = await readFile(MIGRATION_URL, 'utf8');
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
      )
    `);
    const existing = await client.query<{ id: string }>(
      'SELECT id FROM schema_migrations WHERE id = $1',
      [MIGRATION_ID],
    );

    if (existing.rowCount === 1) {
      await client.query('COMMIT');
      return { applied: false, migrationId: MIGRATION_ID };
    }

    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [MIGRATION_ID]);
    await client.query('COMMIT');
    return { applied: true, migrationId: MIGRATION_ID };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
