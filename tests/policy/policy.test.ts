import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RETENTION } from '../../packages/contracts/src/constants';
import { PushPayloadSchema } from '../../packages/contracts/src/notifications';
import { describe, expect, it } from 'vitest';

import {
  ACTIVE_TRACKING_STATE,
  POLICY_RETENTION,
  STOP_TRACKING_TRIGGERS,
  applyStopTrackingPolicy,
  redactForLog,
} from './policy-model';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const REQUIRED_DOCUMENTS = [
  'README.md',
  'architecture-security-boundary.md',
  'threat-model.md',
  'data-inventory-retention.md',
  'abuse-and-operations.md',
  'privacy-and-deletion-draft.md',
  'store-disclosures-draft.md',
  'physical-device-checklist.md',
] as const;

function readRepoFile(path: string): string {
  return readFileSync(join(REPO_ROOT, path), 'utf8');
}

describe('required privacy and security documents', () => {
  it('keeps the complete document set', () => {
    const actual = readdirSync(join(REPO_ROOT, 'docs/milestone-1')).sort();
    expect(actual).toEqual([...REQUIRED_DOCUMENTS].sort());
  });

  it('states scope, legal limit, consent, deletion, and business boundaries', () => {
    const corpus = REQUIRED_DOCUMENTS.map((name) => readRepoFile(`docs/milestone-1/${name}`)).join(
      '\n',
    );

    expect(corpus).toMatch(/private[^\n]*US|private US/i);
    expect(corpus).toMatch(/adults? age 18|adults? 18/i);
    expect(corpus).toContain('Repository controls do not certify legal compliance');
    expect(corpus).toMatch(/counsel/i);
    expect(corpus).toMatch(/fresh[\s\S]{0,80}Apple and Google[^\n]*review/i);
    expect(corpus).toMatch(/withdraw consent|consent withdrawal|withdraws location consent/i);
    expect(corpus).toMatch(/account deletion/i);
    expect(corpus).toMatch(/do not sell|does not sell|no data is sold/i);
    expect(corpus).toMatch(
      /no[\s\S]{0,40}advertising[\s\S]{0,40}analytics|does not use[\s\S]{0,80}analytics/i,
    );
    expect(corpus).toMatch(/manual physical-device gate[\s\S]{0,40}open/i);
    expect(corpus).toMatch(/does not claim completed testing[\s\S]{0,40}credentialed/i);
  });
});

describe('retention policy', () => {
  it('uses a five-minute coordinate ceiling and 30-day redacted audit period', () => {
    expect(POLICY_RETENTION.coordinateTtlCeilingMs).toBe(300_000);
    expect(POLICY_RETENTION.redactedSecurityAuditMs).toBe(2_592_000_000);
    expect(RETENTION.rawLocationRedisTtlMs).toBeLessThanOrEqual(
      POLICY_RETENTION.coordinateTtlCeilingMs,
    );
  });

  it('matches the shared audit retention while keeping provider proof open', () => {
    const inventory = readRepoFile('docs/milestone-1/data-inventory-retention.md');
    const index = readRepoFile('docs/milestone-1/README.md');

    expect(RETENTION.securityAuditMs).toBe(POLICY_RETENTION.redactedSecurityAuditMs);
    expect(inventory).toMatch(/Provider deletion\s+and expiry evidence remain open/);
    expect(index).toMatch(/broader distribution stays blocked/i);
  });
});

describe('log and push redaction', () => {
  it('redacts nested coordinates, credentials, contact data, and report text', () => {
    const sanitized = redactForLog({
      event: 'location.rejected',
      latitudeDegrees: 47.6205,
      nested: {
        longitudeDegrees: -122.3493,
        authorization: 'Bearer secret',
        email: 'tester@example.com',
        description: 'free-form report',
      },
      requestId: 'request-1',
    });
    const serialized = JSON.stringify(sanitized);

    expect(serialized).toContain('location.rejected');
    expect(serialized).toContain('request-1');
    expect(serialized).not.toContain('47.6205');
    expect(serialized).not.toContain('-122.3493');
    expect(serialized).not.toContain('Bearer secret');
    expect(serialized).not.toContain('tester@example.com');
    expect(serialized).not.toContain('free-form report');
  });

  it('strips coordinate-shaped unknown fields from push payloads', () => {
    const parsed = PushPayloadSchema.parse({
      version: 1,
      notificationId: '10000000-0000-4000-8000-000000000001',
      roundId: '20000000-0000-4000-8000-000000000002',
      type: 'proximity.nearby_zombie',
      observedAt: '2026-07-25T12:00:00.000Z',
      expiresAt: '2026-07-25T12:00:30.000Z',
      latitudeDegrees: 47.6205,
      longitudeDegrees: -122.3493,
    });

    expect(parsed).not.toHaveProperty('latitudeDegrees');
    expect(parsed).not.toHaveProperty('longitudeDegrees');
  });
});

describe('stop-tracking transitions', () => {
  it.each(STOP_TRACKING_TRIGGERS)('closes every sink for %s', (trigger) => {
    const stopped = applyStopTrackingPolicy(ACTIVE_TRACKING_STATE, trigger);

    expect(stopped).toEqual({
      state: 'stopped',
      backgroundTaskRegistered: false,
      queuedSampleCount: 0,
      serverAcceptsSamples: false,
      transientCoordinatePresent: false,
      proximityTokenValid: false,
    });
  });
});
