import 'dotenv/config';
import { createDatabaseClients, closeDatabaseClients } from './client.js';
import { migrate, migrationStatus, rollback } from './migrations.js';

const command = process.argv[2];
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required');
}

const clients = createDatabaseClients(databaseUrl);

try {
  if (command === 'migrate') {
    await migrate(clients.pool);
  } else if (command === 'rollback') {
    await rollback(clients.pool);
  } else if (command === 'check') {
    const status = await migrationStatus(clients.pool);
    const pending = status.filter((migration) => !migration.applied);
    if (pending.length > 0) {
      throw new Error(
        `Pending migrations: ${pending.map((item) => item.version).join(', ')}`,
      );
    }
  } else {
    throw new Error('Expected command: migrate, rollback, or check');
  }
} finally {
  await closeDatabaseClients(clients);
}
