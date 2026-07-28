import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const requireFromDatabase = createRequire(
  new URL('../../packages/database/package.json', import.meta.url),
);
const { Client } = requireFromDatabase('pg');

function required(name) {
  const value = process.env[name]?.trim();
  if (value === undefined || value.length === 0) throw new Error(`${name} is required`);
  return value;
}

async function migrate(ownerUrl) {
  await new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['db:migrate'], {
      stdio: ['ignore', 'ignore', 'ignore'],
      env: { ...process.env, DATABASE_URL: ownerUrl },
    });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('Migration failed'))));
  });
}

async function setLoginPassword(client, role, password) {
  const result = await client.query(
    "SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1, $2) AS sql",
    [role, password],
  );
  await client.query(result.rows[0].sql);
}

async function provisionRoles(ownerUrl) {
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query("SET statement_timeout = '30s'");
    await client.query(`DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zombio_deletion_worker') THEN
          CREATE ROLE zombio_deletion_worker NOLOGIN NOINHERIT;
        END IF;
      END
    $$`);
    await setLoginPassword(client, 'zombio_app', required('ZOMBIO_API_DATABASE_PASSWORD'));
    await setLoginPassword(
      client,
      'zombio_deletion_worker',
      required('ZOMBIO_DELETION_DATABASE_PASSWORD'),
    );
    await setLoginPassword(
      client,
      'zombio_audit_retention',
      required('ZOMBIO_RETENTION_DATABASE_PASSWORD'),
    );
    const deletionProcedure = await client.query(`
      SELECT procedure_record.oid IS NOT NULL AS present,
             COALESCE(procedure_record.prosecdef, false) AS security_definer
        FROM (SELECT to_regprocedure('process_pending_account_deletions(integer)') AS oid) expected
   LEFT JOIN pg_proc procedure_record ON procedure_record.oid = expected.oid
    `);
    if (
      deletionProcedure.rows[0]?.present !== true ||
      deletionProcedure.rows[0]?.security_definer !== true
    ) {
      throw new Error('The deletion worker security-definer procedure is not installed');
    }
    await client.query('GRANT USAGE ON SCHEMA public TO zombio_deletion_worker');
    await client.query(
      'REVOKE ALL ON FUNCTION process_pending_account_deletions(integer) FROM PUBLIC',
    );
    await client.query(
      'GRANT EXECUTE ON FUNCTION process_pending_account_deletions(integer) TO zombio_deletion_worker',
    );
  } finally {
    await client.end();
  }
}

try {
  const ownerUrl = required('ZOMBIO_MIGRATION_DATABASE_URL');
  await migrate(ownerUrl);
  await provisionRoles(ownerUrl);
  process.stdout.write(
    `${JSON.stringify({ schemaVersion: 1, component: 'deployment', event: 'database.predeploy.completed', outcome: 'passed' })}\n`,
  );
} catch {
  process.stderr.write(
    `${JSON.stringify({ schemaVersion: 1, component: 'deployment', event: 'database.predeploy.failed', outcome: 'failed' })}\n`,
  );
  process.exitCode = 1;
}
