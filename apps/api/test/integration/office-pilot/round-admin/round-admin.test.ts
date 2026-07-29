import { migrate } from '@zombio/database';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import pg from 'pg';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdministratorAccess } from '../../../../src/modules/admin/access';
import { registerAdminRoutes } from '../../../../src/modules/admin/routes';
import { AdminService } from '../../../../src/modules/admin/service';
import type {
  AdminStore,
  AuthenticatedSessionPrincipal,
} from '../../../../src/modules/admin/types';
import { PasskeyService } from '../../../../src/modules/passkeys/service';
import { AdminElevationTokens } from '../../../../src/modules/passkeys/tokens';
import type { WebAuthnProvider } from '../../../../src/modules/passkeys/types';
import { createDatabase } from '../../../../../../packages/database/src/database';
import { IdentityRoundsRepository } from '../../../../../../packages/database/src/repositories/identity-rounds';
import { createPostgresPasskeyRepository } from '../../../../../../packages/database/src/repositories/passkeys';
import { createPostgresRoundOperationsRepository } from '../../../../../../packages/database/src/repositories/round-operations';

const { Pool } = pg;
const NOW = new Date('2030-01-01T00:00:00.000Z');
const IDS = {
  accounts: [
    '10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003',
    '10000000-0000-4000-8000-000000000004',
  ],
  players: [
    '20000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000004',
  ],
} as const;

let environment: RealServiceEnvironment | undefined;
let pool: pg.Pool | undefined;

beforeAll(async () => {
  environment = await startRealServiceEnvironment();
  await migrate(environment.databaseUrl);
  pool = new Pool({ connectionString: environment.databaseUrl, max: 8 });
});

afterAll(async () => {
  await pool?.end();
  await environment?.stop();
});

beforeEach(async () => {
  if (pool === undefined) throw new Error('PostgreSQL was not started');
  await pool.query(`TRUNCATE
    admin_passkey_challenges, admin_passkeys, admin_bootstrap_secrets,
    general_round_invitation_uses, general_round_invitations,
    notification_deliveries, notification_outbox, moderation_actions, security_audits,
    idempotency_records, abuse_reports, round_events, infection_attempts, proximity_evidence,
    round_forfeits, round_participants, rounds, auth_sessions, devices,
    adult_eligibility_decisions, consent_withdrawals, account_consents, players, accounts
    CASCADE`);
  for (let index = 0; index < IDS.accounts.length; index += 1) {
    await pool.query(
      `INSERT INTO accounts (id, email, password_hash, status)
       VALUES ($1, $2, 'password-hash', 'active')`,
      [IDS.accounts[index], `round-admin-${index}@example.test`],
    );
    await pool.query(`INSERT INTO players (id, account_id, display_name) VALUES ($1, $2, $3)`, [
      IDS.players[index],
      IDS.accounts[index],
      index === 0 ? 'Primary administrator' : `Player ${index}`,
    ]);
    await pool.query(
      `INSERT INTO account_consents
        (account_id, terms_version, privacy_version, location_processing_accepted_at)
       VALUES ($1, 'terms-v1', 'privacy-v1', $2)`,
      [IDS.accounts[index], NOW],
    );
    await pool.query(
      `INSERT INTO adult_eligibility_decisions
        (account_id, status, policy_version, attested_at)
       VALUES ($1, 'eligible', 'adult-v1', $2)`,
      [IDS.accounts[index], NOW],
    );
  }
});

function dependencies() {
  if (pool === undefined) throw new Error('PostgreSQL was not started');
  const consent = { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' };
  return {
    identity: new IdentityRoundsRepository(createDatabase(pool)),
    operations: createPostgresRoundOperationsRepository(pool, consent),
    passkeys: createPostgresPasskeyRepository(pool),
  };
}

async function createRound() {
  const { operations } = dependencies();
  return operations.createRound({
    administratorAccountId: IDS.accounts[0],
    name: 'Office pilot',
    now: NOW,
    requestId: 'round-create-request',
    safetyEndsAt: new Date('2030-01-01T03:00:00.000Z'),
    startsAt: new Date('2030-01-01T01:00:00.000Z'),
  });
}

describe('round administration persistence', () => {
  it('stores only a general-invite hash, enforces maximum use atomically, and preserves targeted invites', async () => {
    if (pool === undefined) throw new Error('PostgreSQL was not started');
    const { identity, operations } = dependencies();
    const round = await createRound();
    const general = await operations.createGeneralInvite({
      administratorAccountId: IDS.accounts[0],
      expiresAt: new Date('2030-01-01T00:45:00.000Z'),
      idempotencyKey: 'general-invite-key-0001',
      maximumUses: 1,
      now: NOW,
      requestId: 'general-invite-create',
      roundId: round.roundId,
    });
    expect(general.kind).toBe('created');
    if (general.kind !== 'created') throw new Error('General invite was not created');

    const stored = await pool.query<{ code_hash: Buffer }>(
      'SELECT code_hash FROM general_round_invitations WHERE id = $1',
      [general.invite.id],
    );
    expect(stored.rows[0]?.code_hash).toHaveLength(32);
    expect(JSON.stringify(stored.rows)).not.toContain(general.invite.code);
    expect(JSON.stringify(await operations.listGeneralInvites(round.roundId))).not.toContain(
      general.invite.code,
    );

    const targeted = await identity.createRoundInvite({
      creatorAccountId: IDS.accounts[0],
      expiresAt: new Date('2030-01-01T00:45:00.000Z'),
      idempotencyKey: 'targeted-invite-key-001',
      inviteePlayerId: IDS.players[1],
      inviteId: 'targeted-invite-code-0001',
      now: NOW,
      requestId: 'targeted-invite-create',
      roundId: round.roundId,
    });
    expect(targeted.kind).toBe('created');

    await expect(
      identity.joinRound({
        accountId: IDS.accounts[1],
        consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' },
        idempotencyKey: 'targeted-join-key-0001',
        inviteCode: 'targeted-invite-code-0001',
        now: NOW,
        playerId: IDS.players[1],
        requestId: 'targeted-join',
        roundId: round.roundId,
      }),
    ).resolves.toMatchObject({ kind: 'joined' });
    await expect(
      identity.joinRound({
        accountId: IDS.accounts[2],
        consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' },
        idempotencyKey: 'general-join-key-00001',
        inviteCode: general.invite.code,
        now: NOW,
        playerId: IDS.players[2],
        requestId: 'general-join',
        roundId: round.roundId,
      }),
    ).resolves.toMatchObject({ kind: 'joined' });
    await expect(
      identity.joinRound({
        accountId: IDS.accounts[3],
        consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' },
        idempotencyKey: 'general-join-key-00002',
        inviteCode: general.invite.code,
        now: NOW,
        playerId: IDS.players[3],
        requestId: 'general-join-over-limit',
        roundId: round.roundId,
      }),
    ).resolves.toEqual({ kind: 'invite-invalid' });
    const use = await pool.query<{ use_count: number }>(
      'SELECT use_count FROM general_round_invitations WHERE id = $1',
      [general.invite.id],
    );
    expect(use.rows[0]?.use_count).toBe(1);
  });

  it('lists joined rounds only and returns a location-free roster only to members', async () => {
    const { identity } = dependencies();
    const round = await createRound();
    await identity.createRoundInvite({
      creatorAccountId: IDS.accounts[0],
      expiresAt: new Date('2030-01-01T00:45:00.000Z'),
      idempotencyKey: 'roster-invite-key-0001',
      inviteePlayerId: IDS.players[1],
      inviteId: 'roster-invite-code-0001',
      now: NOW,
      requestId: 'roster-invite',
      roundId: round.roundId,
    });
    await identity.joinRound({
      accountId: IDS.accounts[1],
      consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' },
      idempotencyKey: 'roster-join-key-00001',
      inviteCode: 'roster-invite-code-0001',
      now: NOW,
      playerId: IDS.players[1],
      requestId: 'roster-join',
      roundId: round.roundId,
    });
    await createRound();

    const listed = await identity.listRounds({ limit: 10, playerId: IDS.players[1] });
    expect(listed.rounds.map(({ id }) => id)).toEqual([round.roundId]);
    const roster = await identity.getRoundRoster(round.roundId, IDS.players[1]);
    expect(roster).toEqual({
      members: [{ displayName: 'Player 1', playerId: IDS.players[1] }],
      roundId: round.roundId,
    });
    expect(JSON.stringify(roster)).not.toMatch(/location|distance|direction|nearby/iu);
    await expect(identity.getRoundRoster(round.roundId, IDS.players[2])).resolves.toBeNull();
  });

  it('uses one audited cancellation path and removes transient state for every participant', async () => {
    if (pool === undefined) throw new Error('PostgreSQL was not started');
    const { operations } = dependencies();
    const round = await createRound();
    await pool.query(
      `INSERT INTO round_participants (round_id, player_id) VALUES ($1, $2), ($1, $3)`,
      [round.roundId, IDS.players[1], IDS.players[2]],
    );
    const clock = { now: () => NOW };
    const access = new AdministratorAccess(
      {
        clock,
        store: {
          findAdministratorIdentity: async () => ({
            displayName: 'Primary administrator',
            email: 'round-admin-0@example.test',
            id: IDS.accounts[0],
            role: 'administrator',
          }),
        },
      },
      [IDS.accounts[0]],
    );
    const deleteRound = vi.fn(async () => undefined);
    const service = new AdminService({
      access,
      clock,
      locationStops: { deletePlayer: vi.fn(), deleteRound },
      operations,
      store: {} as AdminStore,
    });
    const principal: AuthenticatedSessionPrincipal = {
      accountId: IDS.accounts[0],
      accountStatus: 'active',
      adultEligible: true,
      currentConsent: true,
      playerId: IDS.players[0],
      sessionId: '30000000-0000-4000-8000-000000000001',
    };

    await expect(
      service.emergencyStopRound(principal, round.roundId, 'safety stop', 'emergency-stop'),
    ).resolves.toMatchObject({ status: 'canceled' });
    expect(deleteRound.mock.calls).toEqual([
      [round.roundId, IDS.players[1]],
      [round.roundId, IDS.players[2]],
    ]);
    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM security_audits
       WHERE subject_id = $1 AND action = 'admin.round_canceled'`,
      [round.roundId],
    );
    expect(audit.rows).toHaveLength(1);
  });

  it('rejects an ordinary password session on privileged administrator routes', async () => {
    const { operations } = dependencies();
    await createRound();
    const clock = { now: () => NOW };
    const principal: AuthenticatedSessionPrincipal = {
      accountId: IDS.accounts[0],
      accountStatus: 'active',
      adultEligible: true,
      currentConsent: true,
      playerId: IDS.players[0],
      sessionId: '30000000-0000-4000-8000-000000000001',
    };
    const access = new AdministratorAccess(
      {
        clock,
        store: {
          findAdministratorIdentity: async () => ({
            displayName: 'Primary administrator',
            email: 'round-admin-0@example.test',
            id: IDS.accounts[0],
            role: 'administrator',
          }),
        },
      },
      [IDS.accounts[0]],
    );
    const service = new AdminService({
      access,
      clock,
      operations,
      store: { environment: 'production' } as AdminStore,
    });
    const app = Fastify();
    await registerAdminRoutes(app, {
      admin: service,
      auth: { authenticateAccessToken: async () => principal },
      elevation: {
        verify: async (token) => {
          if (token !== 'valid-elevation-token') throw new Error('invalid elevation');
        },
      },
    });
    try {
      const ordinary = await app.inject({
        headers: { authorization: 'Bearer ordinary-password-session' },
        method: 'GET',
        url: '/api/v1/admin/rounds',
      });
      expect(ordinary.statusCode).toBe(403);
      const elevated = await app.inject({
        headers: {
          authorization: 'Bearer ordinary-password-session',
          'x-admin-elevation': 'valid-elevation-token',
        },
        method: 'GET',
        url: '/api/v1/admin/rounds',
      });
      expect(elevated.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

describe('passkey administration', () => {
  it('consumes the bootstrap secret once and issues a separate 15-minute elevated token', async () => {
    if (pool === undefined) throw new Error('PostgreSQL was not started');
    const { passkeys } = dependencies();
    const bootstrap = await passkeys.issueBootstrapSecret({
      expiresAt: new Date('2030-01-01T01:00:00.000Z'),
      now: NOW,
    });
    const rawBootstrap = await pool.query<{ secret_hash: Buffer }>(
      'SELECT secret_hash FROM admin_bootstrap_secrets WHERE id = $1',
      [bootstrap.id],
    );
    expect(rawBootstrap.rows[0]?.secret_hash).toHaveLength(32);
    expect(JSON.stringify(rawBootstrap.rows)).not.toContain(bootstrap.secret);

    const principal: AuthenticatedSessionPrincipal = {
      accountId: IDS.accounts[0],
      accountStatus: 'active',
      adultEligible: true,
      currentConsent: true,
      playerId: IDS.players[0],
      sessionId: '30000000-0000-4000-8000-000000000001',
    };
    const clock = { now: () => NOW };
    const access = new AdministratorAccess(
      {
        clock,
        store: {
          findAdministratorIdentity: async () => ({
            displayName: 'Primary administrator',
            email: 'round-admin-0@example.test',
            id: IDS.accounts[0],
            role: 'administrator',
          }),
        },
      },
      [IDS.accounts[0]],
    );
    const credentialId = new Uint8Array(16).fill(7);
    const webauthn: WebAuthnProvider = {
      authenticationOptions: async ({ challenge }) => ({ challenge }),
      registrationOptions: async ({ challenge }) => ({ challenge }),
      verifyAuthentication: async () => ({ newCounter: 1, verified: true }),
      verifyRegistration: async () => ({
        backedUp: true,
        credentialId,
        deviceType: 'multiDevice',
        publicKey: new Uint8Array(32).fill(8),
        signatureCounter: 0,
        transports: ['internal'],
        verified: true,
      }),
    };
    const elevations = new AdminElevationTokens(new Uint8Array(32).fill(9), clock);
    const service = new PasskeyService(
      { access, clock, elevationTokens: elevations, store: passkeys, webauthn },
      {
        expectedOrigin: 'https://admin.example.test',
        rpId: 'admin.example.test',
        rpName: 'ZombIO operations',
      },
    );
    const registration = await service.beginRegistration(
      principal,
      { bootstrapSecret: bootstrap.secret },
      false,
    );
    await service.verifyRegistration(principal, {
      challengeId: registration.challengeId,
      credential: { id: Buffer.from(credentialId).toString('base64url') },
      name: 'Primary passkey',
    });
    await expect(passkeys.consumeBootstrapSecret(bootstrap.secret, NOW)).resolves.toBe(false);

    const authentication = await service.beginAuthentication(principal);
    const elevation = await service.verifyAuthentication(principal, {
      challengeId: authentication.challengeId,
      credential: { id: Buffer.from(credentialId).toString('base64url') },
    });
    expect(elevation.amr).toEqual(['pwd', 'webauthn']);
    expect(Date.parse(elevation.expiresAt) - Date.parse(elevation.issuedAt)).toBe(15 * 60_000);
    await expect(elevations.verify(elevation.token, principal)).resolves.toBeUndefined();
    await expect(
      elevations.verify(elevation.token, { ...principal, sessionId: crypto.randomUUID() }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
