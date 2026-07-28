import { createHash } from 'node:crypto';

import { migrate } from '@zombio/database';
import { DeterministicGameEngine } from '@zombio/game-engine';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import pg from 'pg';
import { createClient, type RedisClientType } from 'redis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  GameDeadlineRecovery,
  GameTimerWorker,
  RedisGameTimerStore,
  type RedisGameTimerClient,
} from '../../../src/jobs/game-timers';
import { createPostgresGameRuntimeRepository } from '../../../../../packages/database/src/repositories/game-runtime';

const { Pool } = pg;

const IDS = {
  accounts: ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'],
  players: ['20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002'],
  devices: ['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002'],
  sessions: ['40000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002'],
  round: '50000000-0000-4000-8000-000000000001',
  participants: ['60000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000002'],
  evidence: '70000000-0000-4000-8000-000000000001',
} as const;

let services: RealServiceEnvironment | undefined;
let pool: pg.Pool | undefined;
let redis: RedisClientType | undefined;

beforeAll(async () => {
  services = await startRealServiceEnvironment();
  await migrate(services.databaseUrl);
  pool = new Pool({ connectionString: services.databaseUrl, max: 8 });
  redis = createClient({ url: services.redisUrl });
  await redis.connect();
});

afterAll(async () => {
  await redis?.quit();
  await pool?.end();
  await services?.stop();
});

beforeEach(async () => {
  if (pool === undefined || redis === undefined) throw new Error('Real services were not started');
  await pool.query(`TRUNCATE
    notification_deliveries, notification_outbox, round_events, infection_attempts,
    proximity_evidence, round_forfeits, round_participants, rounds, auth_sessions,
    devices, adult_eligibility_decisions, account_consents, players, accounts
    CASCADE`);
  await redis.flushDb();
});

async function seedRound(startsAt: Date): Promise<void> {
  if (pool === undefined) throw new Error('PostgreSQL was not started');
  for (let index = 0; index < IDS.accounts.length; index += 1) {
    const accountId = IDS.accounts[index];
    const playerId = IDS.players[index];
    const deviceId = IDS.devices[index];
    const sessionId = IDS.sessions[index];
    if (
      accountId === undefined ||
      playerId === undefined ||
      deviceId === undefined ||
      sessionId === undefined
    ) {
      throw new Error('Fixture IDs are incomplete');
    }
    await pool.query(
      `INSERT INTO accounts (id, email, password_hash, status)
       VALUES ($1, $2, 'not-a-real-password-hash', 'active')`,
      [accountId, `runtime-${index}@example.test`],
    );
    await pool.query(
      `INSERT INTO account_consents
        (account_id, terms_version, privacy_version, location_processing_accepted_at)
       VALUES ($1, '2026-01', '2026-01', $2)`,
      [accountId, startsAt],
    );
    await pool.query(
      `INSERT INTO adult_eligibility_decisions
        (account_id, status, policy_version, attested_at)
       VALUES ($1, 'eligible', '2026-01', $2)`,
      [accountId, startsAt],
    );
    await pool.query(`INSERT INTO players (id, account_id, display_name) VALUES ($1, $2, $3)`, [
      playerId,
      accountId,
      `Runtime ${index}`,
    ]);
    await pool.query(
      `INSERT INTO devices
        (id, account_id, platform, push_token_ciphertext, push_token_hash,
         app_version, locale, time_zone, last_seen_at)
       VALUES ($1, $2, 'ios', $3, $4, '1.0.0', 'en-US', 'UTC', $5)`,
      [
        deviceId,
        accountId,
        Buffer.from(`ciphertext-${index}`),
        Buffer.alloc(32, index + 1),
        startsAt,
      ],
    );
    await pool.query(
      `INSERT INTO auth_sessions
        (id, account_id, device_id, refresh_token_hash, issued_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        sessionId,
        accountId,
        deviceId,
        Buffer.alloc(32, index + 11),
        startsAt,
        new Date(startsAt.getTime() + 24 * 60 * 60_000),
      ],
    );
  }
  await pool.query(
    `INSERT INTO rounds (id, name, status, starts_at)
     VALUES ($1, 'Authoritative runtime', 'scheduled', $2)`,
    [IDS.round, startsAt],
  );
  for (let index = 0; index < IDS.participants.length; index += 1) {
    await pool.query(
      `INSERT INTO round_participants (id, round_id, player_id, joined_at)
       VALUES ($1, $2, $3, $4)`,
      [IDS.participants[index], IDS.round, IDS.players[index], startsAt],
    );
  }
}

describe('authoritative game runtime with real PostgreSQL and Redis', () => {
  it('commits roles, infection, outbox, timers, recovery, and winner in PostgreSQL', async () => {
    if (pool === undefined || redis === undefined) {
      throw new Error('Real services were not started');
    }
    const startedAt = new Date(Date.now() + 1_000);
    await seedRound(startedAt);
    const repository = createPostgresGameRuntimeRepository(pool, new DeterministicGameEngine());

    const started = await repository.startRound({
      roundId: IDS.round,
      commandId: 'runtime:start:0001',
      now: startedAt,
      seed: 0,
    });
    expect(started.kind).toBe('applied');
    const attacker = started.state?.participants.find(({ state }) => state === 'zombie_active');
    const target = started.state?.participants.find(({ state }) => state === 'survivor');
    if (attacker === undefined || target === undefined)
      throw new Error('Round roles were not assigned');

    const token = 'real-service-proximity-capability';
    const attemptedAt = new Date(startedAt.getTime() + 1_000);
    await pool.query(
      `INSERT INTO proximity_evidence
        (id, opaque_token_hash, round_id, attacker_participant_id, target_participant_id,
         source, verified_within_threshold, observed_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'device_gps', true, $6, $7)`,
      [
        IDS.evidence,
        createHash('sha256').update(token, 'utf8').digest(),
        IDS.round,
        attacker.participantId,
        target.participantId,
        attemptedAt,
        new Date(attemptedAt.getTime() + 60_000),
      ],
    );

    const infectionInput = {
      attackerPlayerId: attacker.playerId,
      commandId: 'runtime:infection:0001',
      idempotencyKey: 'runtime-infection-idempotency-0001',
      minimumIntervalMs: 10_000,
      now: attemptedAt,
      opaqueTokenHash: createHash('sha256').update(token, 'utf8').digest(),
      roundId: IDS.round,
    } as const;
    const concurrent = await Promise.all([
      repository.startInfection(infectionInput),
      repository.startInfection(infectionInput),
    ]);
    const infection = concurrent.find(({ kind }) => kind === 'applied');
    const replay = concurrent.find(({ kind }) => kind === 'duplicate');
    if (infection === undefined || replay === undefined) {
      throw new Error('Concurrent idempotent infection did not serialize');
    }
    expect(infection.kind).toBe('applied');
    expect(infection.attempt).toMatchObject({ status: 'pending', roundId: IDS.round });
    expect(replay.kind).toBe('duplicate');
    expect(replay.attempt?.id).toBe(infection.attempt?.id);

    const pendingOutbox = await pool.query<{ notification_type: string }>(
      'SELECT notification_type FROM notification_outbox ORDER BY created_at',
    );
    expect(pendingOutbox.rows.map(({ notification_type: type }) => type)).toContain(
      'infection.started',
    );

    const timers = new RedisGameTimerStore(
      redis as unknown as RedisGameTimerClient,
      'test:runtime',
    );
    const recovery = new GameDeadlineRecovery(repository, timers);
    expect(await recovery.reconcile(100)).toBe(1);
    const deadline = new Date(infection.attempt?.reversalDeadline ?? 'invalid');
    expect(await timers.claimDue(new Date(deadline.getTime() - 1), 10)).toEqual([]);
    expect(await recovery.reconcile(100)).toBe(1);

    const worker = new GameTimerWorker({ repository, timers });
    expect(await worker.runOnce(new Date(deadline.getTime() + 1), 10)).toBe(1);
    const authoritative = await pool.query<{
      status: string;
      winner_player_id: string | null;
    }>('SELECT status, winner_player_id FROM rounds WHERE id = $1', [IDS.round]);
    expect(authoritative.rows[0]).toEqual({
      status: 'completed',
      winner_player_id: target.playerId,
    });
    const storedInfection = await pool.query<{ status: string; confirmed_at: Date | null }>(
      'SELECT status, confirmed_at FROM infection_attempts WHERE id = $1',
      [infection.attempt?.id],
    );
    expect(storedInfection.rows[0]?.status).toBe('confirmed');
    expect(storedInfection.rows[0]?.confirmed_at).toBeInstanceOf(Date);
    expect(await repository.listPendingDeadlines(100)).toEqual([]);
  });

  it('reverses and forfeits idempotently while PostgreSQL decides the no-winner outcome', async () => {
    if (pool === undefined) throw new Error('PostgreSQL was not started');
    const startedAt = new Date(Date.now() + 1_000);
    await seedRound(startedAt);
    const repository = createPostgresGameRuntimeRepository(pool, new DeterministicGameEngine());
    const started = await repository.startRound({
      roundId: IDS.round,
      commandId: 'runtime:start:0002',
      now: startedAt,
      seed: 1,
    });
    const attacker = started.state?.participants.find(({ state }) => state === 'zombie_active');
    const target = started.state?.participants.find(({ state }) => state === 'survivor');
    if (attacker === undefined || target === undefined)
      throw new Error('Round roles were not assigned');

    const token = 'reversal-proximity-capability';
    const attemptedAt = new Date(startedAt.getTime() + 1_000);
    const hash = createHash('sha256').update(token, 'utf8').digest();
    await pool.query(
      `INSERT INTO proximity_evidence
        (id, opaque_token_hash, round_id, attacker_participant_id, target_participant_id,
         source, verified_within_threshold, observed_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'device_gps', true, $6, $7)`,
      [
        IDS.evidence,
        hash,
        IDS.round,
        attacker.participantId,
        target.participantId,
        attemptedAt,
        new Date(attemptedAt.getTime() + 60_000),
      ],
    );
    const infection = await repository.startInfection({
      attackerPlayerId: attacker.playerId,
      commandId: 'runtime:infection:0002',
      idempotencyKey: 'runtime-infection-idempotency-0002',
      minimumIntervalMs: 10_000,
      now: attemptedAt,
      opaqueTokenHash: hash,
      roundId: IDS.round,
    });
    if (infection.attempt === null) throw new Error('Infection was not created');
    const reversedAt = new Date(attemptedAt.getTime() + 1_000);
    const reversed = await repository.reverseInfection({
      attemptId: infection.attempt.id,
      commandId: 'runtime:reverse:0001',
      now: reversedAt,
      playerId: target.playerId,
    });
    expect(reversed).toMatchObject({ kind: 'applied', attempt: { status: 'reversed' } });
    const reverseReplay = await repository.reverseInfection({
      attemptId: infection.attempt.id,
      commandId: 'runtime:reverse:0001',
      now: new Date(reversedAt.getTime() + 1),
      playerId: target.playerId,
    });
    expect(reverseReplay.kind).toBe('duplicate');

    const forfeitedAt = new Date(reversedAt.getTime() + 1_000);
    const forfeited = await repository.forfeitParticipant({
      commandId: 'runtime:forfeit:0001',
      idempotencyKey: 'runtime-forfeit-idempotency-0001',
      now: forfeitedAt,
      playerId: target.playerId,
      reason: 'player_request',
      roundId: IDS.round,
    });
    expect(forfeited).toMatchObject({
      kind: 'applied',
      state: { status: 'completed', winnerPlayerId: null, outcome: 'no-winner' },
    });
    const forfeitReplay = await repository.forfeitParticipant({
      commandId: 'runtime:forfeit:0001',
      idempotencyKey: 'runtime-forfeit-idempotency-0001',
      now: new Date(forfeitedAt.getTime() + 1),
      playerId: target.playerId,
      reason: 'player_request',
      roundId: IDS.round,
    });
    expect(forfeitReplay.kind).toBe('duplicate');
    const round = await pool.query<{ status: string; winner_player_id: string | null }>(
      'SELECT status, winner_player_id FROM rounds WHERE id = $1',
      [IDS.round],
    );
    expect(round.rows[0]).toEqual({ status: 'completed', winner_player_id: null });
  });
});
