import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migrationUrl = new URL(
  '../migrations/0001_foundation.up.sql',
  import.meta.url,
);

describe('foundation migration', () => {
  it('defines all durable game and operations tables', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    for (const table of [
      'accounts',
      'rounds',
      'round_participants',
      'proximity_grants',
      'infections',
      'round_events',
      'notification_deliveries',
      'abuse_reports',
      'audit_events',
    ]) {
      expect(sql).toContain(`CREATE TABLE ${table}`);
    }
  });

  it('guards every durable JSON payload against location data', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    expect(sql).toContain('jsonb_contains_location_data');
    expect(sql.match(/CHECK \(NOT jsonb_contains_location_data/g)).toHaveLength(
      6,
    );
  });
});
