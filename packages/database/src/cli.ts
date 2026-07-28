import { migrate } from './migrate';

const action = process.argv[2];
if (action !== 'up') {
  throw new Error('Usage: pnpm db:migrate (only the forward-only "up" action is supported)');
}

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl === undefined || databaseUrl.length === 0) {
  throw new Error('DATABASE_URL is required');
}

const result = await migrate(databaseUrl);
process.stdout.write(
  `${result.applied ? 'Applied' : 'Already applied through'} ${result.migrationId}` +
    `${result.appliedMigrationIds.length > 0 ? ` (${result.appliedMigrationIds.join(', ')})` : ''}\n`,
);
