import { migrate } from '@zombio/database';
import {
  LOCATION_POLICY,
  LocationIngestionService,
  RedisTransientLocationStore,
  type RawLocationSample,
  type RedisLocationClient,
} from '@zombio/location';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import pg from 'pg';
import { createClient, type RedisClientType } from 'redis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  AuthenticatedLocationIngestionService,
  LocationAccessError,
  LocationDataPolicy,
  PostgresLocationAuthority,
} from '../../../src/modules/location';
import { createApiComposition, type ApiCompositionConfig } from '../../../src/composition';

const { Pool } = pg;
const NOW = new Date('2026-07-28T12:00:00.000Z');
const IDS = {
  accounts: ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'],
  players: ['20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002'],
  rounds: ['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002'],
  participants: [
    '40000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000002',
    '40000000-0000-4000-8000-000000000003',
  ],
} as const;

let services: RealServiceEnvironment | undefined;
let pool: pg.Pool | undefined;
let redis: RedisClientType | undefined;
let store: RedisTransientLocationStore | undefined;

beforeAll(async () => {
  services = await startRealServiceEnvironment();
  await migrate(services.databaseUrl);
  pool = new Pool({ connectionString: services.databaseUrl, max: 4 });
  redis = createClient({ url: services.redisUrl });
  await redis.connect();
  const client: RedisLocationClient = {
    del: (keys) => redis!.del(typeof keys === 'string' ? keys : [...keys]),
    get: (key) => redis!.get(key),
    scanIterator: (options) => redis!.scanIterator(options),
    set: (key, value, options) => redis!.set(key, value, options),
  };
  store = new RedisTransientLocationStore(client);
});

afterAll(async () => {
  await redis?.quit();
  await pool?.end();
  await services?.stop();
});

beforeEach(async () => {
  if (pool === undefined || redis === undefined) throw new Error('Real services were not started');
  await pool.query(`TRUNCATE
    notification_deliveries, notification_outbox, security_audits, moderation_actions,
    abuse_reports, round_events, infection_attempts, proximity_evidence, round_forfeits,
    round_participants, rounds, consent_withdrawals, adult_eligibility_decisions,
    account_consents, players, accounts CASCADE`);
  await redis.flushDb();
  await seedAuthority();
});

async function seedAuthority(): Promise<void> {
  if (pool === undefined) throw new Error('PostgreSQL was not started');
  for (let index = 0; index < IDS.accounts.length; index += 1) {
    await pool.query(
      `INSERT INTO accounts (id, email, password_hash, status)
       VALUES ($1, $2, 'test-only-hash', 'active')`,
      [IDS.accounts[index], `policy-${index}@example.test`],
    );
    await pool.query(
      `INSERT INTO account_consents
        (account_id, terms_version, privacy_version, location_processing_accepted_at, recorded_at)
       VALUES ($1, 'terms-current', 'privacy-current', $2, $2)`,
      [IDS.accounts[index], NOW],
    );
    await pool.query(`INSERT INTO players (id, account_id, display_name) VALUES ($1, $2, $3)`, [
      IDS.players[index],
      IDS.accounts[index],
      `Policy ${index}`,
    ]);
  }
  for (const roundId of IDS.rounds) {
    await pool.query(
      `INSERT INTO rounds (id, name, status, starts_at) VALUES ($1, 'Policy round', 'active', $2)`,
      [roundId, NOW],
    );
  }
  await pool.query(
    `INSERT INTO round_participants (id, round_id, player_id, joined_at)
     VALUES ($1, $2, $3, $4), ($5, $2, $6, $4), ($7, $8, $3, $4)`,
    [
      IDS.participants[0],
      IDS.rounds[0],
      IDS.players[0],
      NOW,
      IDS.participants[1],
      IDS.players[1],
      IDS.participants[2],
      IDS.rounds[1],
    ],
  );
}

function sample(roundId: string, playerId: string, sequence: number): RawLocationSample {
  return {
    playerId,
    roundId,
    platform: 'ios',
    source: 'device_gps',
    capturedAt: NOW,
    receivedAt: NOW,
    sequence,
    latitudeDegrees: 47.6205,
    longitudeDegrees: -122.3493,
    horizontalAccuracyMeters: 5,
    speedMetersPerSecond: 0,
    isBackground: false,
  };
}

function productionPolicy(): LocationDataPolicy {
  if (pool === undefined || store === undefined) throw new Error('Real services were not started');
  return new LocationDataPolicy(
    store,
    new PostgresLocationAuthority(pool, {
      termsVersion: 'terms-current',
      privacyVersion: 'privacy-current',
    }),
  );
}

function compositionConfig(environment: RealServiceEnvironment): ApiCompositionConfig {
  return {
    accessTokenKey: new Uint8Array(32).fill(1),
    administratorAccountIds: [],
    databaseUrl: environment.databaseUrl,
    eligibilityTokenKey: new Uint8Array(32).fill(2),
    environment: 'development',
    host: '127.0.0.1',
    policy: {
      adultEligibilityVersion: 'adult-current',
      privacyVersion: 'privacy-current',
      termsVersion: 'terms-current',
    },
    port: 0,
    pushTokenKey: new Uint8Array(32).fill(3),
    redisUrl: environment.redisUrl,
    timerPollMs: 250,
  };
}

describe('runtime location policy with real PostgreSQL and Redis', () => {
  it('uses exact round-scoped and account-wide Redis deletion', async () => {
    if (store === undefined) throw new Error('Redis was not started');
    await store.put(sample(IDS.rounds[0], IDS.players[0], 1), LOCATION_POLICY.transientTtlMs);
    await store.put(sample(IDS.rounds[1], IDS.players[0], 1), LOCATION_POLICY.transientTtlMs);
    await store.put(sample(IDS.rounds[0], IDS.players[1], 1), LOCATION_POLICY.transientTtlMs);
    const policy = productionPolicy();

    await policy.deleteRound(IDS.rounds[0], IDS.players[0]);
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[0])).toBeNull();
    expect(await store.getCurrent(IDS.rounds[1], IDS.players[0])).not.toBeNull();
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[1])).not.toBeNull();

    await policy.deleteAccount(IDS.accounts[0]);
    expect(await store.getCurrent(IDS.rounds[1], IDS.players[0])).toBeNull();
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[1])).not.toBeNull();
  });

  it('rejects withdrawn or stale consent and reconciles Redis from PostgreSQL', async () => {
    if (pool === undefined || store === undefined)
      throw new Error('Real services were not started');
    const policy = productionPolicy();
    await store.put(sample(IDS.rounds[0], IDS.players[0], 1), LOCATION_POLICY.transientTtlMs);
    await store.put(sample(IDS.rounds[0], IDS.players[1], 1), LOCATION_POLICY.transientTtlMs);
    expect(await policy.mayTrack(IDS.rounds[0], IDS.players[0])).toBe(true);

    await pool.query(
      `UPDATE account_consents SET privacy_version = 'privacy-stale' WHERE account_id = $1`,
      [IDS.accounts[0]],
    );
    expect(await policy.mayTrack(IDS.rounds[0], IDS.players[0])).toBe(false);
    await pool.query(
      `UPDATE account_consents SET privacy_version = 'privacy-current' WHERE account_id = $1`,
      [IDS.accounts[0]],
    );
    expect(await policy.mayTrack(IDS.rounds[0], IDS.players[0])).toBe(true);

    await pool.query(
      `INSERT INTO consent_withdrawals
        (account_id, consent, idempotency_key, withdrawn_at)
       VALUES ($1, 'terms', 'policy-withdrawal', $2)`,
      [IDS.accounts[0], new Date(NOW.getTime() + 1_000)],
    );
    expect(await policy.mayTrack(IDS.rounds[0], IDS.players[0])).toBe(false);
    await expect(policy.reconcile()).resolves.toBe(1);
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[0])).toBeNull();
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[1])).not.toBeNull();

    await pool.query(`UPDATE accounts SET status = 'suspended' WHERE id = $1`, [IDS.accounts[1]]);
    await expect(policy.reconcile()).resolves.toBe(1);
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[1])).toBeNull();
  });

  it('rechecks PostgreSQL after the write and deletes a stop-race sample', async () => {
    if (pool === undefined || store === undefined)
      throw new Error('Real services were not started');
    const authority = new PostgresLocationAuthority(pool, {
      termsVersion: 'terms-current',
      privacyVersion: 'privacy-current',
    });
    let checks = 0;
    const service = new AuthenticatedLocationIngestionService(
      new LocationIngestionService(store, { now: () => NOW }),
      {
        deleteTransientLocation: (roundId, playerId) => store!.deleteRound(roundId, playerId),
        async isActiveParticipant(roundId, playerId) {
          checks += 1;
          if (checks === 2) {
            await pool!.query(
              `INSERT INTO consent_withdrawals
                (account_id, consent, idempotency_key, withdrawn_at)
               VALUES ($1, 'location_processing', 'race-withdrawal', $2)`,
              [IDS.accounts[0], new Date(NOW.getTime() + 1_000)],
            );
          }
          return authority.mayTrack(roundId, playerId);
        },
        maySimulate: async () => false,
      },
      { now: () => NOW },
    );

    await expect(
      service.submit({
        principal: {
          kind: 'player',
          accountId: IDS.accounts[0],
          playerId: IDS.players[0],
          platform: 'ios',
        },
        roundId: IDS.rounds[0],
        source: 'device_gps',
        subjectPlayerId: IDS.players[0],
        body: {
          capturedAt: NOW.toISOString(),
          sequence: 1,
          latitudeDegrees: 47.6205,
          longitudeDegrees: -122.3493,
          horizontalAccuracyMeters: 5,
          speedMetersPerSecond: 0,
          isBackground: false,
        },
      }),
    ).rejects.toEqual(new LocationAccessError('PARTICIPANT_NOT_FOUND'));
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[0])).toBeNull();
  });

  it('replays a safety block with account-wide cleanup and leaves the blocked player intact', async () => {
    if (pool === undefined || store === undefined || services === undefined) {
      throw new Error('Real services were not started');
    }
    await store.put(sample(IDS.rounds[0], IDS.players[0], 1), LOCATION_POLICY.transientTtlMs);
    await store.put(sample(IDS.rounds[1], IDS.players[0], 1), LOCATION_POLICY.transientTtlMs);
    await store.put(sample(IDS.rounds[0], IDS.players[1], 1), LOCATION_POLICY.transientTtlMs);
    await pool.query(
      `INSERT INTO player_pair_blocks
        (id, blocker_player_id, blocked_player_id, idempotency_key, created_at)
       VALUES ('50000000-0000-4000-8000-000000000001', $1, $2, 'safety-replay', $3)`,
      [IDS.players[0], IDS.players[1], NOW],
    );
    const composition = await createApiComposition(compositionConfig(services), {
      runMigrations: false,
      startWorkers: false,
    });
    try {
      await composition.createSafetyBlock(
        {
          accountId: IDS.accounts[0],
          accountStatus: 'active',
          adultEligible: true,
          currentConsent: true,
          playerId: IDS.players[0],
          sessionId: '60000000-0000-4000-8000-000000000001',
        },
        IDS.players[1],
        'safety-replay',
      );
    } finally {
      await composition.close();
    }

    expect(await store.getCurrent(IDS.rounds[0], IDS.players[0])).toBeNull();
    expect(await store.getCurrent(IDS.rounds[1], IDS.players[0])).toBeNull();
    expect(await store.getCurrent(IDS.rounds[0], IDS.players[1])).not.toBeNull();
  });
});
