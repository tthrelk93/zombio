import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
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

function listTypeScriptFiles(path: string): string[] {
  const absolute = join(REPO_ROOT, path);
  return readdirSync(absolute).flatMap((entry) => {
    if (entry === 'node_modules') {
      return [];
    }

    const child = join(absolute, entry);
    if (statSync(child).isDirectory()) {
      return listTypeScriptFiles(relative(REPO_ROOT, child));
    }
    return entry.endsWith('.ts') || entry.endsWith('.tsx') ? [child] : [];
  });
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

  it('makes the upstream audit-retention mismatch a distribution blocker', () => {
    const inventory = readRepoFile('docs/milestone-1/data-inventory-retention.md');
    const index = readRepoFile('docs/milestone-1/README.md');

    expect(RETENTION.securityAuditMs).not.toBe(POLICY_RETENTION.redactedSecurityAuditMs);
    expect(inventory).toMatch(/open\s+implementation gap/);
    expect(index).toContain('broader distribution stays blocked');
  });
});

describe('prohibited coordinate sinks', () => {
  it('keeps coordinate columns out of PostgreSQL definitions', () => {
    const migration = readRepoFile('packages/database/migrations/0001_platform.sql');
    const schema = readRepoFile('packages/database/src/schema.ts');
    const coordinateField =
      /^\s*(latitude|longitude|coordinates?|geohash|precise_location|location_sample)\w*\s*(?:[:a-z])/im;

    expect(migration).not.toMatch(coordinateField);
    expect(schema).not.toMatch(coordinateField);
  });

  it('keeps coordinates out of admin, notification, and fixture contracts', () => {
    const forbidden =
      /\b(latitudeDegrees|longitudeDegrees|coordinates?|geohash|preciseLocation|locationSample)\b/;
    const files = [
      'packages/contracts/src/admin.ts',
      'packages/contracts/src/notifications.ts',
      'packages/notifications/src/index.ts',
      ...listTypeScriptFiles('packages/test-support').map((path) => relative(REPO_ROOT, path)),
    ];

    for (const file of files) {
      expect(readRepoFile(file), file).not.toMatch(forbidden);
    }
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

  it('does not log sensitive identifiers directly in current TypeScript sources', () => {
    const sensitiveLogCall =
      /console\.(?:debug|info|log|warn|error)\([^\n]*(?:latitude|longitude|coordinate|password|authorization|refreshToken|accessToken|pushToken)/i;
    const sources = ['apps', 'packages', 'tools'].flatMap(listTypeScriptFiles);

    for (const source of sources) {
      expect(readFileSync(source, 'utf8'), relative(REPO_ROOT, source)).not.toMatch(
        sensitiveLogCall,
      );
    }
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
