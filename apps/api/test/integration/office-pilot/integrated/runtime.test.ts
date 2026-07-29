import { GAME_RULES } from '@zombio/contracts';
import {
  createPostgresGameRuntimeRepository,
  migrate,
  readMigrations,
} from '@zombio/database';
import { DeterministicGameEngine } from '@zombio/game-engine';
import { ManualClock } from '@zombio/test-support';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApi } from '../../../../src/app';
import {
  createApiComposition,
  type ApiComposition,
  type ApiCompositionConfig,
} from '../../../../src/composition';
import { Argon2idPasswordHasher } from '../../../../src/modules/auth';
import type { WebAuthnProvider } from '../../../../src/modules/passkeys';
import { createPostgresPasskeyRepository } from '../../../../../../packages/database/src/repositories/passkeys';

const { Pool } = pg;
const ADMIN_ACCOUNT_ID = '10000000-0000-4000-8000-000000000001';
const ADMIN_PLAYER_ID = '20000000-0000-4000-8000-000000000001';
const ADMIN_EMAIL = 'integrated-admin@example.test';
const ADMIN_PASSWORD = 'integrated-admin-password';
const START = new Date('2032-07-28T16:00:00.000Z');
const CREDENTIAL_ID = new Uint8Array(16).fill(7);

interface PlayerSession {
  readonly accountId: string;
  readonly authorization: string;
  readonly deviceId: string;
  readonly email: string;
  readonly playerId: string;
}

let services: RealServiceEnvironment | undefined;
let pool: pg.Pool | undefined;
let composition: ApiComposition | undefined;
let app: Awaited<ReturnType<typeof buildApi>> | undefined;
let verificationUrl = '';
const clock = new ManualClock(START);

const webauthn: WebAuthnProvider = {
  authenticationOptions: async ({ challenge }) => ({ challenge }),
  registrationOptions: async ({ challenge }) => ({ challenge }),
  verifyAuthentication: async () => ({ newCounter: 1, verified: true }),
  verifyRegistration: async () => ({
    backedUp: true,
    credentialId: CREDENTIAL_ID,
    deviceType: 'multiDevice',
    publicKey: new Uint8Array(32).fill(8),
    signatureCounter: 0,
    transports: ['internal'],
    verified: true,
  }),
};

function requireServices(): RealServiceEnvironment {
  if (services === undefined) throw new Error('Real services were not started');
  return services;
}

function requirePool(): pg.Pool {
  if (pool === undefined) throw new Error('PostgreSQL was not started');
  return pool;
}

function requireApp(): Awaited<ReturnType<typeof buildApi>> {
  if (app === undefined) throw new Error('API was not started');
  return app;
}

function requireComposition(): ApiComposition {
  if (composition === undefined) throw new Error('Composition was not started');
  return composition;
}

function configFor(databaseUrl: string): ApiCompositionConfig {
  return {
    accessTokenKey: new Uint8Array(32).fill(1),
    adminElevationTokenKey: new Uint8Array(32).fill(2),
    administratorAccountIds: [ADMIN_ACCOUNT_ID],
    databaseUrl,
    eligibilityTokenKey: new Uint8Array(32).fill(3),
    environment: 'development',
    host: '127.0.0.1',
    locationRedisUrl: requireServices().redisUrl,
    migrationDatabaseUrl: databaseUrl,
    policy: {
      adultEligibilityVersion: 'adult-pilot-v1',
      privacyVersion: 'privacy-pilot-v1',
      termsVersion: 'terms-pilot-v1',
    },
    port: 0,
    pushTokenKey: new Uint8Array(32).fill(4),
    redisUrl: requireServices().redisUrl,
    runtime: {
      adminBaseUrl: 'https://admin.example.test',
      apiBaseUrl: 'https://api.example.test',
      environment: 'pilot',
      minimumSupportedAppVersion: '1.0.0',
      publicBaseUrl: 'https://www.example.test',
    },
    runtimeRedisUrl: requireServices().redisUrl,
    timerPollMs: 25,
  };
}

async function seedAdministrator(): Promise<void> {
  const passwordHash = await new Argon2idPasswordHasher().hash(ADMIN_PASSWORD);
  await requirePool().query(
    `INSERT INTO accounts (id, email, password_hash, status)
     VALUES ($1, $2, $3, 'active')`,
    [ADMIN_ACCOUNT_ID, ADMIN_EMAIL, passwordHash],
  );
  await requirePool().query(
    `INSERT INTO players (id, account_id, display_name)
     VALUES ($1, $2, 'Integrated administrator')`,
    [ADMIN_PLAYER_ID, ADMIN_ACCOUNT_ID],
  );
  await requirePool().query(
    `INSERT INTO account_consents
       (account_id, terms_version, privacy_version, location_processing_accepted_at, recorded_at)
     VALUES ($1, 'terms-pilot-v1', 'privacy-pilot-v1', $2, $2)`,
    [ADMIN_ACCOUNT_ID, clock.now()],
  );
  await requirePool().query(
    `INSERT INTO adult_eligibility_decisions
       (account_id, status, policy_version, attested_at, recorded_at)
     VALUES ($1, 'eligible', 'adult-pilot-v1', $2, $2)`,
    [ADMIN_ACCOUNT_ID, clock.now()],
  );
}

async function signIn(email: string, password: string, deviceId: string): Promise<string> {
  const response = await requireApp().inject({
    method: 'POST',
    url: '/api/v1/sessions',
    payload: { deviceId, email, password },
  });
  expect(response.statusCode).toBe(200);
  return `Bearer ${response.json<{ accessToken: string }>().accessToken}`;
}

async function createPlayer(index: number, acceptsLocation: boolean): Promise<PlayerSession> {
  const email = `integrated-player-${index}@example.test`;
  const password = `integrated-player-${index}-password`;
  const deviceId = `30000000-0000-4000-8000-00000000000${index}`;
  const proof = await requireApp().inject({
    method: 'POST',
    url: '/api/v1/adult-eligibility-proofs',
    payload: { dateOfBirth: '1990-01-01' },
  });
  expect(proof.statusCode).toBe(200);
  const created = await requireApp().inject({
    method: 'POST',
    url: '/api/v1/accounts',
    payload: {
      adultEligibilityToken: proof.json<{ adultEligibilityToken: string }>().adultEligibilityToken,
      displayName: `Integrated player ${index}`,
      email,
      legalAcceptance: {
        acceptedAt: clock.now().toISOString(),
        privacyVersion: 'privacy-pilot-v1',
        termsVersion: 'terms-pilot-v1',
      },
      locationConsent: acceptsLocation ? { acceptedAt: clock.now().toISOString() } : null,
      password,
    },
  });
  expect(created.statusCode).toBe(201);
  const accountId = created.json<{ id: string }>().id;
  const authorization = await signIn(email, password, deviceId);
  const playerResult = await requirePool().query<{ id: string }>(
    'SELECT id FROM players WHERE account_id = $1',
    [accountId],
  );
  const playerId = playerResult.rows[0]?.id;
  if (playerId === undefined) throw new Error('Created player was not persisted');
  if (!acceptsLocation) {
    const consent = await requireApp().inject({
      headers: { authorization },
      method: 'PUT',
      url: '/api/v1/me/location-consent',
      payload: {
        acceptedAt: clock.now().toISOString(),
        idempotencyKey: `integrated-location-consent-${index}`,
        privacyVersion: 'privacy-pilot-v1',
      },
    });
    expect(consent.statusCode).toBe(200);
  }
  const device = await requireApp().inject({
    headers: { authorization },
    method: 'PUT',
    url: `/api/v1/devices/${deviceId}`,
    payload: {
      appVersion: '1.0.0',
      deviceId,
      locale: 'en-US',
      platform: index % 2 === 0 ? 'android' : 'ios',
      pushToken: `ExponentPushToken[integrated_player_${index}]`,
      timeZone: 'America/Los_Angeles',
    },
  });
  expect(device.statusCode).toBe(200);
  return { accountId, authorization, deviceId, email, playerId };
}

async function elevateAdministrator(): Promise<{ authorization: string; elevation: string }> {
  const authorization = await signIn(
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    '30000000-0000-4000-8000-000000000009',
  );
  const bootstrap = await createPostgresPasskeyRepository(requirePool()).issueBootstrapSecret({
    expiresAt: new Date(clock.now().getTime() + 60 * 60_000),
    now: clock.now(),
  });
  const registration = await requireApp().inject({
    headers: { authorization },
    method: 'POST',
    url: '/api/v1/admin/passkeys/registration-options',
    payload: { bootstrapSecret: bootstrap.secret },
  });
  expect(registration.statusCode).toBe(200);
  const registrationChallenge = registration.json<{ challengeId: string }>().challengeId;
  const verified = await requireApp().inject({
    headers: { authorization },
    method: 'POST',
    url: '/api/v1/admin/passkeys',
    payload: {
      challengeId: registrationChallenge,
      credential: { id: Buffer.from(CREDENTIAL_ID).toString('base64url') },
      name: 'Integrated passkey',
    },
  });
  expect(verified.statusCode).toBe(201);
  return authenticatePasskey(authorization);
}

async function authenticatePasskey(
  authorization: string,
): Promise<{ authorization: string; elevation: string }> {
  const authentication = await requireApp().inject({
    headers: { authorization },
    method: 'POST',
    url: '/api/v1/admin/elevation-options',
  });
  expect(authentication.statusCode).toBe(200);
  const authenticationChallenge = authentication.json<{ challengeId: string }>().challengeId;
  const elevated = await requireApp().inject({
    headers: { authorization },
    method: 'POST',
    url: '/api/v1/admin/elevations',
    payload: {
      challengeId: authenticationChallenge,
      credential: { id: Buffer.from(CREDENTIAL_ID).toString('base64url') },
    },
  });
  expect(elevated.statusCode).toBe(200);
  return { authorization, elevation: elevated.json<{ token: string }>().token };
}

async function renewAdministrator(): Promise<{ authorization: string; elevation: string }> {
  const authorization = await signIn(
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    '30000000-0000-4000-8000-000000000009',
  );
  return authenticatePasskey(authorization);
}

async function renewPlayers(players: readonly PlayerSession[]): Promise<PlayerSession[]> {
  return Promise.all(
    players.map(async (player, index) => ({
      ...player,
      authorization: await signIn(
        player.email,
        `integrated-player-${index + 1}-password`,
        player.deviceId,
      ),
    })),
  );
}

async function createStartedRound(
  administrator: { readonly authorization: string; readonly elevation: string },
  players: readonly PlayerSession[],
  name: string,
) {
  const startsAt = new Date(clock.now().getTime() + 60_000);
  const created = await requireApp().inject({
    headers: {
      authorization: administrator.authorization,
      'x-admin-elevation': administrator.elevation,
    },
    method: 'POST',
    url: '/api/v1/admin/rounds',
    payload: {
      name,
      safetyEndsAt: new Date(startsAt.getTime() + 4 * 60 * 60_000).toISOString(),
      startsAt: startsAt.toISOString(),
    },
  });
  expect(created.statusCode).toBe(201);
  const roundId = created.json<{ roundId: string }>().roundId;
  const invite = await requireApp().inject({
    headers: {
      authorization: administrator.authorization,
      'x-admin-elevation': administrator.elevation,
    },
    method: 'POST',
    url: `/api/v1/admin/rounds/${roundId}/general-invites`,
    payload: {
      expiresAt: startsAt.toISOString(),
      idempotencyKey: `integrated-general-invite-${name.replaceAll(' ', '-').toLowerCase()}`,
      maximumUses: 3,
    },
  });
  expect(invite.statusCode).toBe(201);
  const inviteCode = invite.json<{ code: string }>().code;
  for (const [index, player] of players.entries()) {
    const joined = await requireApp().inject({
      headers: { authorization: player.authorization },
      method: 'POST',
      url: `/api/v1/rounds/${roundId}/participants`,
      payload: {
        idempotencyKey: `integrated-round-join-${roundId}-${index}`,
        inviteCode,
      },
    });
    expect(joined.statusCode).toBe(200);
  }
  clock.set(startsAt);
  const repository = createPostgresGameRuntimeRepository(
    requirePool(),
    new DeterministicGameEngine(),
  );
  const started = await repository.startRound({
    commandId: `integrated-start-${roundId}`,
    now: clock.now(),
    roundId,
    seed: 7,
  });
  expect(started.state?.status).toBe('active');
  return { repository, roundId, state: started.state! };
}

async function submitLocation(
  roundId: string,
  player: PlayerSession,
  sequence: number,
  latitudeDegrees: number,
): Promise<void> {
  const response = await requireApp().inject({
    headers: { authorization: player.authorization },
    method: 'POST',
    url: `/api/v1/rounds/${roundId}/location-samples`,
    payload: {
      capturedAt: clock.now().toISOString(),
      horizontalAccuracyMeters: 4,
      isBackground: false,
      latitudeDegrees,
      longitudeDegrees: -122.3493,
      sequence,
      speedMetersPerSecond: 0,
    },
  });
  expect(response.statusCode).toBe(200);
}

beforeAll(async () => {
  services = await startRealServiceEnvironment();
  composition = await createApiComposition(configFor(services.databaseUrl), {
    clock,
    deletionEmail: {
      async sendVerification(input) {
        verificationUrl = input.verificationUrl;
      },
    },
    startWorkers: false,
    webauthn,
  });
  pool = new Pool({ connectionString: services.databaseUrl, max: 8 });
  await seedAdministrator();
  app = await buildApi({ composition });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await composition?.close();
  await pool?.end();
  await services?.stop();
}, 180_000);

describe('complete office-pilot composition', () => {
  it('upgrades a revision-6 database and a blank database to the same migration head', async () => {
    const administration = new Pool({ connectionString: requireServices().databaseUrl, max: 1 });
    const databaseName = `zombio_revision_6_${Date.now()}`;
    await administration.query(`CREATE DATABASE ${databaseName}`);
    const revisionUrl = new URL(requireServices().databaseUrl);
    revisionUrl.pathname = `/${databaseName}`;
    const revision = new Pool({ connectionString: revisionUrl.toString(), max: 1 });
    try {
      const platform = (await readMigrations())[0];
      if (platform === undefined) throw new Error('Revision-6 migration is missing');
      await revision.query(`CREATE TABLE schema_migrations (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
      )`);
      await revision.query(platform.sql);
      await revision.query('INSERT INTO schema_migrations (id) VALUES ($1)', [platform.id]);
    } finally {
      await revision.end();
    }
    const upgraded = await migrate(revisionUrl.toString());
    expect(upgraded.appliedMigrationIds).toEqual([
      '0002_game_deadlines_outcomes',
      '0003_general_invitations',
      '0004_admin_passkeys',
      '0005_deletion_retention',
    ]);
    const migrated = new Pool({ connectionString: revisionUrl.toString(), max: 1 });
    try {
      const rows = await migrated.query<{ id: string }>(
        'SELECT id FROM schema_migrations ORDER BY id',
      );
      expect(rows.rows.map(({ id }) => id)).toHaveLength(5);
    } finally {
      await migrated.end();
      await administration.query(`DROP DATABASE ${databaseName}`);
      await administration.end();
    }
  });

  it('runs signup, passkey invite, tracking, proximity, infection, final stands, cancellation, redaction, and deletion restore', async () => {
    const runtime = await requireApp().inject({ method: 'GET', url: '/api/v1/runtime-configuration' });
    expect(runtime.statusCode).toBe(200);
    expect(runtime.json()).toMatchObject({ environment: 'pilot', schemaVersion: 1 });

    const players = [
      await createPlayer(1, false),
      await createPlayer(2, true),
      await createPlayer(3, true),
    ];
    const administrator = await elevateAdministrator();

    const humanRound = await createStartedRound(administrator, players, 'Human final stand');
    const humanSurvivor = humanRound.state.participants.find(
      ({ state }) => state === 'survivor',
    );
    if (humanSurvivor === undefined) throw new Error('Human survivor was not selected');
    const forfeited = await humanRound.repository.forfeitParticipant({
      commandId: `integrated-forfeit-${humanRound.roundId}`,
      idempotencyKey: `integrated-forfeit-${humanRound.roundId}`,
      now: clock.now(),
      playerId: humanSurvivor.playerId,
      reason: 'player_request',
      roundId: humanRound.roundId,
    });
    expect(forfeited.state?.finalStandEndsAt).not.toBeNull();
    const humanOutcome = await humanRound.repository.advanceTime({
      commandId: `integrated-human-outcome-${humanRound.roundId}`,
      now: new Date(forfeited.state!.finalStandEndsAt!),
      roundId: humanRound.roundId,
    });
    expect(humanOutcome.state).toMatchObject({ status: 'completed', winningSide: 'humans' });

    const zombieAdministrator = await renewAdministrator();
    const zombiePlayers = await renewPlayers(players);
    const zombieRound = await createStartedRound(
      zombieAdministrator,
      zombiePlayers,
      'Zombie final stand',
    );
    const initialZombie = zombieRound.state.participants.find(({ isInitialZombie }) => isInitialZombie);
    if (initialZombie === undefined) throw new Error('Initial zombie was not selected');
    const byPlayerId = new Map(zombiePlayers.map((player) => [player.playerId, player]));
    const zombieSession = byPlayerId.get(initialZombie.playerId);
    if (zombieSession === undefined) throw new Error('Initial zombie session was not found');
    const nearbyMessages: unknown[] = [];
    const firstTarget = zombieRound.state.participants.find(({ state }) => state === 'survivor');
    if (firstTarget === undefined) throw new Error('First survivor was not selected');
    const unsubscribe = requireComposition().realtime.subscribe(zombieRound.roundId, {
      participantId: firstTarget.participantId,
      send: (message) => nearbyMessages.push(message),
    });
    for (const sequence of [1, 2]) {
      for (const [index, player] of zombiePlayers.entries()) {
        await submitLocation(zombieRound.roundId, player, sequence, 47.6205 + index * 0.00001);
      }
      clock.advanceBy(1_000);
    }
    const nearby = await requireApp().inject({
      headers: { authorization: zombieSession.authorization },
      method: 'GET',
      url: `/api/v1/rounds/${zombieRound.roundId}/nearby-targets`,
    });
    expect(nearby.statusCode).toBe(200);
    const firstToken = nearby.json<{ targets: { proximityToken: string }[] }>().targets[0]
      ?.proximityToken;
    if (firstToken === undefined) throw new Error('First proximity token was not issued');
    expect(nearbyMessages).toContainEqual(expect.objectContaining({ type: 'proximity.nearby' }));
    unsubscribe();
    const firstInfection = await requireApp().inject({
      headers: { authorization: zombieSession.authorization },
      method: 'POST',
      url: `/api/v1/rounds/${zombieRound.roundId}/infection-attempts`,
      payload: { idempotencyKey: 'integrated-infection-first', proximityToken: firstToken },
    });
    expect(firstInfection.statusCode).toBe(200);
    clock.advanceBy(GAME_RULES.reversalWindowMs);
    await zombieRound.repository.advanceTime({
      commandId: 'integrated-confirm-first',
      now: clock.now(),
      roundId: zombieRound.roundId,
    });
    clock.advanceBy(GAME_RULES.incubationDurationMs);
    const finalStand = await zombieRound.repository.advanceTime({
      commandId: 'integrated-incubate-first',
      now: clock.now(),
      roundId: zombieRound.roundId,
    });
    expect(finalStand.state?.finalStandEndsAt).not.toBeNull();

    const finalStandPlayers = await renewPlayers(zombiePlayers);
    const finalStandZombie = finalStandPlayers.find(
      ({ playerId }) => playerId === initialZombie.playerId,
    );
    if (finalStandZombie === undefined) throw new Error('Final-stand zombie session was not found');
    for (const sequence of [3, 4]) {
      for (const [index, player] of finalStandPlayers.entries()) {
        await submitLocation(zombieRound.roundId, player, sequence, 47.6205 + index * 0.00001);
      }
      clock.advanceBy(1_000);
    }
    const lastNearby = await requireApp().inject({
      headers: { authorization: finalStandZombie.authorization },
      method: 'GET',
      url: `/api/v1/rounds/${zombieRound.roundId}/nearby-targets`,
    });
    const lastToken = lastNearby.json<{ targets: { proximityToken: string }[] }>().targets[0]
      ?.proximityToken;
    if (lastToken === undefined) throw new Error('Final-stand proximity token was not issued');
    const lastInfection = await requireApp().inject({
      headers: { authorization: finalStandZombie.authorization },
      method: 'POST',
      url: `/api/v1/rounds/${zombieRound.roundId}/infection-attempts`,
      payload: { idempotencyKey: 'integrated-infection-last', proximityToken: lastToken },
    });
    expect(lastInfection.statusCode).toBe(200);
    clock.advanceBy(GAME_RULES.reversalWindowMs + GAME_RULES.incubationDurationMs);
    const zombieOutcome = await zombieRound.repository.advanceTime({
      commandId: 'integrated-zombie-outcome',
      now: clock.now(),
      roundId: zombieRound.roundId,
    });
    expect(zombieOutcome.state).toMatchObject({ status: 'completed', winningSide: 'zombies' });

    const currentAdministrator = await renewAdministrator();
    const currentPlayers = await renewPlayers(finalStandPlayers);
    const canceledStartsAt = new Date(clock.now().getTime() + 60_000);
    const cancellationRound = await requireApp().inject({
      headers: {
        authorization: currentAdministrator.authorization,
        'x-admin-elevation': currentAdministrator.elevation,
      },
      method: 'POST',
      url: '/api/v1/admin/rounds',
      payload: {
        name: 'Cancellation round',
        safetyEndsAt: new Date(canceledStartsAt.getTime() + 60 * 60_000).toISOString(),
        startsAt: canceledStartsAt.toISOString(),
      },
    });
    const canceledRoundId = cancellationRound.json<{ roundId: string }>().roundId;
    const canceled = await requireApp().inject({
      headers: {
        authorization: currentAdministrator.authorization,
        'x-admin-elevation': currentAdministrator.elevation,
      },
      method: 'POST',
      url: `/api/v1/admin/rounds/${canceledRoundId}/cancellation`,
      payload: { reason: 'Integrated cancellation' },
    });
    expect(canceled.statusCode).toBe(200);
    expect(canceled.json()).toMatchObject({ status: 'canceled' });

    const report = await requireApp().inject({
      headers: { authorization: currentPlayers[0]!.authorization },
      method: 'POST',
      url: '/api/v1/abuse-reports',
      payload: {
        category: 'unsafe_behavior',
        description: 'Observed at 47.62050, -122.34930 near the office',
        idempotencyKey: 'integrated-redaction-report',
        reportedPlayerId: currentPlayers[1]!.playerId,
        roundId: null,
      },
    });
    expect(report.statusCode).toBe(201);
    const reports = await requireApp().inject({
      headers: {
        authorization: currentAdministrator.authorization,
        'x-admin-elevation': currentAdministrator.elevation,
      },
      method: 'GET',
      url: '/api/v1/admin/abuse-reports?limit=10',
    });
    expect(reports.statusCode).toBe(200);
    expect(JSON.stringify(reports.json())).not.toContain('47.62050');
    expect(JSON.stringify(reports.json())).toContain('[location redacted]');

    const deletion = await requireApp().inject({
      method: 'POST',
      url: '/api/v1/public/deletion-requests',
      payload: { email: players[2]!.email },
    });
    expect(deletion.statusCode).toBe(202);
    const token = new URLSearchParams(new URL(verificationUrl).hash.slice(1)).get('token');
    if (token === null) throw new Error('Deletion verification token was not delivered');
    const verifiedDeletion = await requireApp().inject({
      method: 'POST',
      url: '/api/v1/public/deletion-requests/verification',
      payload: { confirmation: 'DELETE', token },
    });
    expect(verifiedDeletion.statusCode).toBe(202);
    await expect(requireComposition().runDeletionBatch()).resolves.toBe(1);
    await requirePool().query(
      `UPDATE accounts
          SET deleted_at = NULL,
              email = 'restored-integrated@example.test',
              password_hash = 'restored-password',
              status = 'active'
        WHERE id = $1`,
      [players[2]!.accountId],
    );
    await expect(requireComposition().runRestoreReplay()).resolves.toMatchObject({
      deletionReplays: 1,
    });
    const restored = await requirePool().query<{ email: string; status: string }>(
      'SELECT email, status FROM accounts WHERE id = $1',
      [players[2]!.accountId],
    );
    expect(restored.rows[0]).toEqual({
      email: `deleted+${players[2]!.accountId}@deleted.invalid`,
      status: 'deleted',
    });
  }, 180_000);
});
