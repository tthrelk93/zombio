import { readMigrations, type MigrationDefinition, type MigrationResult } from '@zombio/database';

export const migrationConsumerCanary: {
  readonly read: typeof readMigrations;
  readonly definition: MigrationDefinition | undefined;
  readonly result: MigrationResult | undefined;
} = {
  read: readMigrations,
  definition: undefined,
  result: undefined,
};
