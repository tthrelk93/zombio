import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { Database } from './types.js';

export interface DatabaseClients {
  db: Kysely<Database>;
  pool: Pool;
}

export function createDatabaseClients(databaseUrl: string): DatabaseClients {
  const pool = new Pool({ connectionString: databaseUrl, max: 20 });
  return {
    db: new Kysely<Database>({ dialect: new PostgresDialect({ pool }) }),
    pool,
  };
}

export async function closeDatabaseClients(
  clients: DatabaseClients,
): Promise<void> {
  await clients.db.destroy();
}
