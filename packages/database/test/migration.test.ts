import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const migrationUrl = new URL('../migrations/0001_platform.sql', import.meta.url);

describe('platform migration', () => {
  it('defines the complete authoritative state tables', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    for (const table of [
      'accounts',
      'players',
      'rounds',
      'round_participants',
      'proximity_evidence',
      'infection_attempts',
      'round_events',
      'notification_outbox',
      'abuse_reports',
      'security_audits',
    ]) {
      expect(sql).toContain(`CREATE TABLE ${table}`);
    }
  });

  it('has no columns for precise device positions', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    expect(sql).not.toMatch(/\b(latitude|longitude|coordinates?|geohash)\s+[a-z]/i);
    expect(sql).toContain('privacy_safe_jsonb');
    expect(sql).toContain('Raw device positions live in Redis');
  });

  it('makes authoritative audit streams append-only', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    expect(sql).toContain('round_events_append_only');
    expect(sql).toContain('security_audits_append_only');
  });
});
