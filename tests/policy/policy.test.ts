import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { redactSensitiveText as redactAdminApiText } from '../../apps/api/src/modules/admin/service';
import { redactAuditEvent } from '../../apps/api/src/modules/safety/redacted-audits';
import { redactSensitiveText as redactAdminClientText } from '../../apps/admin/src/domain';
import { LOCATION_PRIVACY_BOUNDARY, RETENTION } from '../../packages/contracts/src/constants';
import { LOCATION_POLICY } from '../../packages/location/src/policy';
import {
  RedisTransientLocationStore,
  type RedisLocationClient,
} from '../../packages/location/src/redis-store';
import type { RawLocationSample } from '../../packages/location/src/types';
import {
  GENERIC_PUSH_BODY,
  GENERIC_PUSH_TITLE,
  PushPayloadPolicyError,
  createPushMessage,
  parsePrivacySafePushPayload,
} from '../../packages/notifications/src/payload-policy';
import { describe, expect, it } from 'vitest';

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

const CLIENT_STOP_REASONS = [
  'blocked',
  'consent-withdrawn',
  'deletion',
  'forfeit',
  'logout',
  'permission-denied',
  'round-ended',
] as const;

const NOTIFICATION_ID = '10000000-0000-4000-8000-000000000001';
const ROUND_ID = '20000000-0000-4000-8000-000000000002';

function readRepoFile(path: string): string {
  return readFileSync(join(REPO_ROOT, path), 'utf8');
}

class MemoryRedisLocationClient implements RedisLocationClient {
  readonly values = new Map<string, string>();
  readonly ttlValues: number[] = [];

  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string, options: { readonly PX: number }): Promise<void> {
    this.values.set(key, value);
    this.ttlValues.push(options.PX);
  }

  async del(keys: string | readonly string[]): Promise<number> {
    const requested = typeof keys === 'string' ? [keys] : keys;
    return requested.reduce((deleted, key) => deleted + Number(this.values.delete(key)), 0);
  }

  async *scanIterator(): AsyncIterable<string> {
    yield* this.values.keys();
  }
}

function rawSample(playerId = 'player-1'): RawLocationSample {
  return {
    playerId,
    roundId: 'round-1',
    platform: 'ios',
    source: 'device_gps',
    capturedAt: new Date('2026-07-25T12:00:00.000Z'),
    receivedAt: new Date('2026-07-25T12:00:01.000Z'),
    sequence: 1,
    latitudeDegrees: 47.6205,
    longitudeDegrees: -122.3493,
    horizontalAccuracyMeters: 5,
    speedMetersPerSecond: null,
    isBackground: false,
  };
}

describe('required privacy and security documents', () => {
  it('keeps the complete document set', () => {
    const actual = readdirSync(join(REPO_ROOT, 'docs/milestone-1')).sort();
    expect(actual).toEqual([...REQUIRED_DOCUMENTS].sort());
  });

  it('states scope, consent, deletion, and business boundaries', () => {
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

  it('keeps legal and physical-device acceptance explicitly open', () => {
    const index = readRepoFile('docs/milestone-1/README.md');
    const checklist = readRepoFile('docs/milestone-1/physical-device-checklist.md');

    expect(index).toMatch(/They do not\s+certify legal compliance/);
    expect(index).toMatch(/requires counsel and a fresh\s+review/i);
    expect(index).toMatch(/manual physical-device gate\s+remains open/i);
    expect(checklist).toMatch(/Gate status: open/i);
    expect(checklist).toMatch(/does not claim completed device testing/i);
  });
});

describe('retention policy', () => {
  it('uses the actual two-minute coordinate TTL within the five-minute ceiling', () => {
    expect(RETENTION.rawLocationRedisTtlMs).toBe(120_000);
    expect(LOCATION_POLICY.transientTtlMs).toBe(RETENTION.rawLocationRedisTtlMs);
    expect(RETENTION.rawLocationRedisTtlMs).toBeLessThanOrEqual(300_000);
  });

  it('enforces the 30-day redacted audit contract in constants, SQL, and documents', () => {
    const inventory = readRepoFile('docs/milestone-1/data-inventory-retention.md');
    const migration = readRepoFile('packages/database/migrations/0001_platform.sql');
    const index = readRepoFile('docs/milestone-1/README.md');
    const securityAuditLines = inventory
      .split('\n')
      .filter((line) => /security.?audit/i.test(line))
      .join('\n');

    expect(RETENTION.securityAuditMs).toBe(30 * 24 * 60 * 60_000);
    expect(RETENTION.securityAuditContent).toBe('redacted_metadata_only');
    expect(migration).toMatch(
      /purge_expired_security_audits\(\)[\s\S]*occurred_at < clock_timestamp\(\) - interval '30 days'/,
    );
    expect(securityAuditLines).not.toMatch(/400 days?/i);
    expect(inventory).toMatch(/Recurring production invocation remains open/i);
    expect(index).toMatch(/Production scheduling of that purge remains open/i);
  });

  it('makes Redis enforce the actual TTL and delete a stopped player', async () => {
    const client = new MemoryRedisLocationClient();
    const store = new RedisTransientLocationStore(client);

    await expect(store.put(rawSample(), RETENTION.rawLocationRedisTtlMs + 1)).rejects.toThrow(
      'privacy boundary',
    );
    await store.put(rawSample(), RETENTION.rawLocationRedisTtlMs);
    expect(client.ttlValues).toEqual([RETENTION.rawLocationRedisTtlMs]);
    expect(await store.getCurrent('round-1', 'player-1')).not.toBeNull();

    await store.deletePlayer('player-1');
    expect(await store.getCurrent('round-1', 'player-1')).toBeNull();
  });
});

describe('prohibited coordinate sinks', () => {
  it('forbids durable coordinates in the shared boundary and database schema', () => {
    const migration = readRepoFile('packages/database/migrations/0001_platform.sql');
    const gameEngine = readdirSync(join(REPO_ROOT, 'packages/game-engine/src'))
      .filter((name) => name.endsWith('.ts'))
      .map((name) => readRepoFile(`packages/game-engine/src/${name}`))
      .join('\n');

    expect(LOCATION_PRIVACY_BOUNDARY).toEqual({
      durableStore: 'none',
      transientStore: 'redis',
      logs: 'forbidden',
      adminApi: 'forbidden',
      pushPayloads: 'forbidden',
      durableAudits: 'forbidden',
    });
    expect(migration).toContain('CREATE DOMAIN privacy_safe_jsonb AS jsonb');
    expect(migration).toMatch(
      /latitude\|longitude\|coordinates\?\|geohash\|precise_location\|location_sample/,
    );
    expect(migration).not.toMatch(/\b(latitude|longitude|coordinates?|geohash)\s+[a-z]/i);
    expect(gameEngine).not.toMatch(/latitude|longitude|coordinates?|geohash/i);
  });

  it('redacts coordinate-like text at API, database, and admin-client boundaries', () => {
    const sensitive = 'Seen at 47.62050, -122.34930; latitude=47.6205';
    const repository = readRepoFile('packages/database/src/repositories/admin-simulation.ts');

    expect(redactAdminApiText(sensitive)).not.toMatch(/47\.6205|-122\.3493/);
    expect(redactAdminClientText(sensitive)).not.toMatch(/47\.6205|-122\.3493/);
    expect(repository).toContain('reason: redactSensitiveText(input.reason)');
    expect(repository).not.toContain('context: { reason: input.reason }');

    const storedAudit = {
      id: 'audit-1',
      occurredAt: new Date('2026-07-25T12:00:00.000Z'),
      actorType: 'admin',
      action: 'moderation.reviewed',
      subjectType: 'player',
      requestId: 'request-1',
      outcome: 'accepted',
      latitudeDegrees: 47.6205,
      arbitraryContext: { longitudeDegrees: -122.3493 },
    } as const;
    const audit = redactAuditEvent(storedAudit);
    expect(JSON.stringify(audit)).not.toMatch(/47\.6205|-122\.3493|arbitraryContext/);
  });

  it('does not send raw exception text to operational log sinks', () => {
    const sinks = [
      'apps/api/src/composition/runtime.ts',
      'tools/load/src/cli.ts',
      'tools/load/src/service-cli.ts',
    ];

    for (const path of sinks) {
      expect(readRepoFile(path), path).not.toMatch(
        /process\.stderr\.write\([\s\S]{0,180}(?:String\(error\)|\$\{message\})/,
      );
    }
  });

  it('rejects coordinate-shaped and unknown push fields before serialization', () => {
    const base = {
      version: 1,
      notificationId: NOTIFICATION_ID,
      roundId: ROUND_ID,
      type: 'round.started',
    } as const;

    expect(() =>
      parsePrivacySafePushPayload({
        ...base,
        nested: { coordinates: [47.6205, -122.3493] },
      }),
    ).toThrow(PushPayloadPolicyError);
    expect(() => parsePrivacySafePushPayload({ ...base, debug: true })).toThrow(
      'outside the shared contract',
    );
  });

  it('uses generic copy and privacy-safe provider data for valid push events', () => {
    const message = createPushMessage({
      destination: { deviceId: 'device-1', token: 'opaque-token' },
      payload: {
        version: 1,
        notificationId: NOTIFICATION_ID,
        roundId: ROUND_ID,
        type: 'round.started',
      },
      expiresAt: new Date('2026-07-25T12:00:30.000Z'),
    });

    expect(message.title).toBe(GENERIC_PUSH_TITLE);
    expect(message.body).toBe(GENERIC_PUSH_BODY);
    expect(JSON.stringify(message.payload)).not.toMatch(
      /latitude|longitude|coordinates?|distance/i,
    );
  });
});

describe('stop-tracking transitions', () => {
  it('clears the actual mobile task configuration and queued samples', () => {
    const source = readRepoFile('apps/mobile/src/location/location-service.ts');
    const stop = source.slice(source.indexOf('async stop('), source.indexOf('async isTracking('));

    expect(stop).toContain('multiRemove([TRACKING_CONFIG_KEY, PENDING_SAMPLES_KEY])');
    expect(stop).toContain('setItem(LAST_STOP_REASON_KEY, reason)');
    expect(stop).toContain('stopUpdates(LOCATION_TASK_NAME)');

    for (const reason of CLIENT_STOP_REASONS) {
      expect(source, reason).toContain(`| '${reason}'`);
    }
  });

  it('wires every integrated client stop event to the controller', () => {
    const client = readRepoFile('apps/mobile/src/use-player-client.ts');

    for (const reason of [
      'blocked',
      'consent-withdrawn',
      'deletion',
      'forfeit',
      'logout',
      'round-ended',
    ]) {
      expect(client, reason).toContain(`location.stop('${reason}')`);
    }
  });

  it('rejects server ingress after account and consent stop states', () => {
    const runtime = readRepoFile('apps/api/src/composition/runtime.ts');
    const ingressPredicate = runtime.slice(
      runtime.indexOf('async isActiveParticipant'),
      runtime.indexOf('async maySimulate'),
    );

    expect(ingressPredicate).toContain('JOIN accounts account_record');
    expect(ingressPredicate).toContain("account_record.status = 'active'");
    expect(ingressPredicate).toMatch(/consent_withdrawals[\s\S]*location_processing/);
  });

  it('deletes server coordinates on stop instead of waiting for TTL expiry', () => {
    const runtime = readRepoFile('apps/api/src/composition/runtime.ts');

    expect(runtime).toContain('transientLocations.deletePlayer');
  });

  it('invalidates proximity use through the authoritative participant check', () => {
    const repository = readRepoFile('packages/database/src/repositories/game-runtime.ts');
    const eligibility = repository.slice(repository.indexOf('private async isEligibleParticipant'));

    expect(eligibility).toContain("participant.status !== 'active'");
    expect(eligibility).toContain("selectFrom('consent_withdrawals')");
    expect(eligibility).toContain("selectFrom('round_forfeits')");
  });
});
