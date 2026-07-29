import { readdir, readFile } from 'node:fs/promises';

import pg from 'pg';

const { Pool } = pg;
const ADVISORY_LOCK_ID = 9_016_144_001;
const MIGRATIONS_URL = new URL('../migrations/', import.meta.url);
const MIGRATION_FILE_PATTERN = /^(\d{4}_[a-z0-9_]+)\.sql$/u;

export interface MigrationResult {
  readonly applied: boolean;
  readonly migrationId: string;
  readonly appliedMigrationIds: readonly string[];
}

export interface MigrationDefinition {
  readonly id: string;
  readonly sql: string;
}

export async function readMigrations(): Promise<readonly MigrationDefinition[]> {
  const entries = await readdir(MIGRATIONS_URL, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && MIGRATION_FILE_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  if (names.length === 0) throw new Error('No database migrations were found');
  for (const [index, name] of names.entries()) {
    const expectedPrefix = String(index + 1).padStart(4, '0');
    if (!name.startsWith(`${expectedPrefix}_`)) {
      throw new Error(
        `Database migrations must be contiguous; expected ${expectedPrefix}, found ${name}`,
      );
    }
  }

  const migrations = await Promise.all(
    names.map(async (name) => {
      const match = MIGRATION_FILE_PATTERN.exec(name);
      if (match?.[1] === undefined) throw new Error(`Invalid migration filename: ${name}`);
      return { id: match[1], sql: await readFile(new URL(name, MIGRATIONS_URL), 'utf8') };
    }),
  );
  if (new Set(migrations.map(({ id }) => id)).size !== migrations.length) {
    throw new Error('Database migration IDs must be unique');
  }
  return migrations;
}

export async function migrate(databaseUrl: string): Promise<MigrationResult> {
  const migrations = await readMigrations();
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
    const existing = await client.query<{ id: string }>('SELECT id FROM schema_migrations');
    const applied = new Set(existing.rows.map(({ id }) => id));
    const known = new Set(migrations.map(({ id }) => id));
    for (const id of applied) {
      if (!known.has(id)) throw new Error(`Database contains an unknown migration: ${id}`);
    }
    let foundPendingMigration = false;
    for (const migration of migrations) {
      if (!applied.has(migration.id)) {
        foundPendingMigration = true;
      } else if (foundPendingMigration) {
        throw new Error(`Database migration history is not a contiguous prefix at ${migration.id}`);
      }
    }
    const appliedMigrationIds: string[] = [];
    for (const migration of migrations) {
      if (applied.has(migration.id)) continue;
      await client.query(migration.sql);
      await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
      appliedMigrationIds.push(migration.id);
    }

    await client.query('COMMIT');
    return {
      applied: appliedMigrationIds.length > 0,
      appliedMigrationIds,
      migrationId: appliedMigrationIds.at(-1) ?? migrations.at(-1)?.id ?? 'none',
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
