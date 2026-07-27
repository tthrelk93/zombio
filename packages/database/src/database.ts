import { Kysely, PostgresDialect } from 'kysely';
import type pg from 'pg';

import type { Database } from './schema';

export function createDatabase(pool: pg.Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
