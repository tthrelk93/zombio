import { createRequire } from 'node:module';

import { databaseUrl } from './database.mjs';

const requireFromDatabase = createRequire(
  new URL('../../packages/database/package.json', import.meta.url),
);
const { Client } = requireFromDatabase('pg');

const command = process.argv[2];
const settings =
  command === 'deletions'
    ? {
        role: 'zombio_deletion_worker',
        password: process.env.ZOMBIO_DELETION_DATABASE_PASSWORD,
        sql: 'SELECT process_pending_account_deletions($1) AS affected_count',
        values: [100],
      }
    : command === 'security-audits'
      ? {
          role: 'zombio_audit_retention',
          password: process.env.ZOMBIO_RETENTION_DATABASE_PASSWORD,
          sql: 'SELECT purge_expired_security_audits() AS affected_count',
          values: [],
        }
      : undefined;

if (settings === undefined) {
  process.stderr.write('Maintenance command must be deletions or security-audits.\n');
  process.exitCode = 1;
} else {
  const client = new Client({ connectionString: databaseUrl(settings.role, settings.password) });
  try {
    await client.connect();
    await client.query("SET statement_timeout = '4min'");
    const result = await client.query(settings.sql, settings.values);
    const affected = Number(result.rows[0]?.affected_count ?? 0);
    process.stdout.write(
      `${JSON.stringify({
        schemaVersion: 1,
        component: 'maintenance',
        event: 'maintenance.completed',
        command,
        outcome: 'passed',
        affected: Number.isSafeInteger(affected) && affected >= 0 ? affected : 0,
      })}\n`,
    );
  } catch {
    process.stderr.write(
      `${JSON.stringify({
        schemaVersion: 1,
        component: 'maintenance',
        event: 'maintenance.failed',
        command,
        outcome: 'failed',
      })}\n`,
    );
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}
