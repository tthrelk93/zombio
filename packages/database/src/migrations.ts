import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';

const migrationDirectory = fileURLToPath(
  new URL('../migrations/', import.meta.url),
);
const migrationPattern =
  /^(?<version>\d+)_(?<name>[a-z0-9_]+)\.(?<direction>up|down)\.sql$/;

export interface MigrationStatus {
  version: string;
  name: string;
  applied: boolean;
  checksum: string;
}

interface MigrationFile {
  version: string;
  name: string;
  direction: 'up' | 'down';
  sql: string;
  checksum: string;
}

const checksum = (contents: string): string =>
  createHash('sha256').update(contents, 'utf8').digest('hex');

async function readMigrations(): Promise<MigrationFile[]> {
  const fileNames = (await readdir(migrationDirectory)).sort();
  const migrations: MigrationFile[] = [];

  for (const fileName of fileNames) {
    const match = migrationPattern.exec(fileName);
    if (!match?.groups) continue;
    const direction = match.groups.direction;
    if (direction !== 'up' && direction !== 'down') continue;
    const sql = await readFile(`${migrationDirectory}/${fileName}`, 'utf8');
    migrations.push({
      version: match.groups.version ?? '',
      name: match.groups.name ?? '',
      direction,
      sql,
      checksum: checksum(sql),
    });
  }

  return migrations;
}

async function prepareMigrationsTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.zombio_migrations (
      version text PRIMARY KEY,
      name text NOT NULL,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )
  `);
}

export async function migrationStatus(pool: Pool): Promise<MigrationStatus[]> {
  const client = await pool.connect();
  try {
    await prepareMigrationsTable(client);
    const applied = await client.query<{
      version: string;
      name: string;
      checksum: string;
    }>('SELECT version, name, checksum FROM public.zombio_migrations');
    const appliedByVersion = new Map(
      applied.rows.map((row) => [row.version, row] as const),
    );
    return (await readMigrations())
      .filter((migration) => migration.direction === 'up')
      .map((migration) => {
        const record = appliedByVersion.get(migration.version);
        if (record && record.checksum !== migration.checksum) {
          throw new Error(
            `Applied migration ${migration.version} checksum changed`,
          );
        }
        return {
          version: migration.version,
          name: migration.name,
          applied: record !== undefined,
          checksum: migration.checksum,
        };
      });
  } finally {
    client.release();
  }
}

export async function migrate(pool: Pool): Promise<MigrationStatus[]> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [2_026_072_501]);
    await prepareMigrationsTable(client);
    const migrations = (await readMigrations()).filter(
      (migration) => migration.direction === 'up',
    );

    for (const migration of migrations) {
      const existing = await client.query<{ checksum: string }>(
        'SELECT checksum FROM public.zombio_migrations WHERE version = $1',
        [migration.version],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].checksum !== migration.checksum) {
          throw new Error(
            `Applied migration ${migration.version} checksum changed`,
          );
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO public.zombio_migrations(version, name, checksum) VALUES ($1, $2, $3)',
          [migration.version, migration.name, migration.checksum],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [2_026_072_501]);
    client.release();
  }
  return migrationStatus(pool);
}

export async function rollback(pool: Pool): Promise<MigrationStatus[]> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [2_026_072_501]);
    await prepareMigrationsTable(client);
    const latest = await client.query<{ version: string; name: string }>(
      'SELECT version, name FROM public.zombio_migrations ORDER BY version DESC LIMIT 1',
    );
    const record = latest.rows[0];
    if (!record) return migrationStatus(pool);
    const down = (await readMigrations()).find(
      (migration) =>
        migration.version === record.version && migration.direction === 'down',
    );
    if (!down) throw new Error(`No down migration for ${record.version}`);
    await client.query('BEGIN');
    try {
      await client.query(down.sql);
      await client.query(
        'DELETE FROM public.zombio_migrations WHERE version = $1',
        [record.version],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [2_026_072_501]);
    client.release();
  }
  return migrationStatus(pool);
}
