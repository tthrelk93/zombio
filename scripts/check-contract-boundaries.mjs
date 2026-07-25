import { readFile } from 'node:fs/promises';

const forbiddenPublishedFields = [
  'latitudeDegrees',
  'longitudeDegrees',
  'horizontalAccuracyMeters',
  'coordinates',
  'geohash',
];

const publishedFiles = [
  'packages/contracts/src/admin.ts',
  'packages/contracts/src/notifications.ts',
];

for (const file of publishedFiles) {
  const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  for (const field of forbiddenPublishedFields) {
    if (source.includes(field)) {
      throw new Error(`${file} contains forbidden published field ${field}`);
    }
  }
}

const migration = await readFile(
  new URL(
    '../packages/database/migrations/0001_foundation.up.sql',
    import.meta.url,
  ),
  'utf8',
);
const durableColumn =
  /^\s*(latitude|longitude|coordinates?|geohash|accuracy)\w*\s+/gim;
if (durableColumn.test(migration)) {
  throw new Error('PostgreSQL migration contains a durable location column');
}

if (!migration.includes('CHECK (NOT jsonb_contains_location_data')) {
  throw new Error(
    'PostgreSQL JSON payloads are missing the location-data guard',
  );
}

console.log('Contract privacy boundaries are intact.');
