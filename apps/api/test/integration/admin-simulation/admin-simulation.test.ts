import { migrate } from '@zombio/database';
import { DeterministicGameEngine } from '@zombio/game-engine';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import Fastify, { type FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AdministratorAccess } from '../../../src/modules/admin/access';
import { registerAdminRoutes } from '../../../src/modules/admin/routes';
import { AdminService } from '../../../src/modules/admin/service';
import type { AuthenticatedSessionPrincipal } from '../../../src/modules/admin/types';
import { ApiModuleError } from '../../../src/modules/auth/errors';
import { registerSimulationRoutes } from '../../../src/modules/simulation/routes';
import { SimulationService } from '../../../src/modules/simulation/service';
import { createPostgresAdminSimulationRepository } from '../../../../../packages/database/src/repositories/admin-simulation';
import { createPostgresGameRuntimeRepository } from '../../../../../packages/database/src/repositories/game-runtime';

const { Pool } = pg;
const NOW = new Date('2026-07-27T20:00:00.000Z');
const IDS = {
  accounts: [
    '10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003',
  ],
  players: [
    '20000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000003',
  ],
  participants: ['30000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003'],
  round: '40000000-0000-4000-8000-000000000001',
  report: '50000000-0000-4000-8000-000000000001',
} as const;

const ADMIN_PRINCIPAL: AuthenticatedSessionPrincipal = {
  accountId: IDS.accounts[0],
  accountStatus: 'active',
  adultEligible: true,
  currentConsent: true,
  playerId: IDS.players[0],
  sessionId: '60000000-0000-4000-8000-000000000001',
};
const NON_ADMIN_PRINCIPAL: AuthenticatedSessionPrincipal = {
  ...ADMIN_PRINCIPAL,
  accountId: IDS.accounts[1],
  playerId: IDS.players[1],
  sessionId: '60000000-0000-4000-8000-000000000002',
};

let services: RealServiceEnvironment | undefined;
let pool: pg.Pool | undefined;

beforeAll(async () => {
  services = await startRealServiceEnvironment();
  await migrate(services.databaseUrl);
  pool = new Pool({ connectionString: services.databaseUrl, max: 8 });
});

afterAll(async () => {
  await pool?.end();
  await services?.stop();
});

beforeEach(async () => {
  if (pool === undefined) throw new Error('PostgreSQL was not started');
  await pool.query(`TRUNCATE
    notification_deliveries, notification_outbox, moderation_actions, security_audits,
    idempotency_records, abuse_reports, round_events, infection_attempts, proximity_evidence,
    round_forfeits, round_participants, rounds, auth_sessions, devices,
    adult_eligibility_decisions, account_consents, players, accounts
    CASCADE`);
  await seedFixture(pool);
});

async function seedFixture(database: pg.Pool): Promise<void> {
  for (let index = 0; index < IDS.accounts.length; index += 1) {
    const accountId = IDS.accounts[index];
    const playerId = IDS.players[index];
    if (accountId === undefined || playerId === undefined)
      throw new Error('Fixture IDs are incomplete');
    await database.query(
      `INSERT INTO accounts (id, email, password_hash, status)
       VALUES ($1, $2, 'not-a-real-password-hash', 'active')`,
      [accountId, `admin-integration-${index}@example.test`],
    );
    await database.query('INSERT INTO players (id, account_id, display_name) VALUES ($1, $2, $3)', [
      playerId,
      accountId,
      index === 0 ? 'Test Administrator' : `Player ${index}`,
    ]);
    if (index > 0) {
      await database.query(
        `INSERT INTO account_consents
          (account_id, terms_version, privacy_version, location_processing_accepted_at)
         VALUES ($1, '2026-01', '2026-01', $2)`,
        [accountId, NOW],
      );
      await database.query(
        `INSERT INTO adult_eligibility_decisions
          (account_id, status, policy_version, attested_at)
         VALUES ($1, 'eligible', '2026-01', $2)`,
        [accountId, NOW],
      );
    }
  }
  await database.query(
    `INSERT INTO rounds (id, name, status, starts_at)
     VALUES ($1, 'Admin integration', 'scheduled', $2)`,
    [IDS.round, NOW],
  );
  for (let index = 0; index < IDS.participants.length; index += 1) {
    await database.query(
      `INSERT INTO round_participants (id, round_id, player_id, joined_at)
       VALUES ($1, $2, $3, $4)`,
      [IDS.participants[index], IDS.round, IDS.players[index + 1], NOW],
    );
  }
  await database.query(
    `INSERT INTO abuse_reports
      (id, reporter_player_id, reported_player_id, round_id, category, description, status)
     VALUES ($1, $2, $3, $4, 'unsafe_behavior', $5, 'open')`,
    [IDS.report, IDS.players[1], IDS.players[2], IDS.round, 'reported at 37.7749,-122.4194'],
  );
}

async function buildApi(
  environment: 'development' | 'production' = 'development',
): Promise<FastifyInstance> {
  if (pool === undefined) throw new Error('PostgreSQL was not started');
  const runtime = createPostgresGameRuntimeRepository(pool, new DeterministicGameEngine());
  const started = await runtime.startRound({
    commandId: `admin-integration:start:${environment}`,
    now: NOW,
    roundId: IDS.round,
    seed: 7,
  });
  if (started.kind !== 'applied') throw new Error('Fixture round did not start');
  const repository = createPostgresAdminSimulationRepository(pool, runtime, environment);
  const clock = { now: () => new Date(NOW.getTime() + 1_000) };
  const access = new AdministratorAccess({ clock, store: repository }, [IDS.accounts[0]]);
  const admin = new AdminService({ access, clock, store: repository });
  const simulation = new SimulationService({ access, clock, store: repository });
  const auth = {
    async authenticateAccessToken(token: string): Promise<AuthenticatedSessionPrincipal> {
      if (token === 'admin-token') return ADMIN_PRINCIPAL;
      if (token === 'player-token') return NON_ADMIN_PRINCIPAL;
      throw new ApiModuleError('AUTH_REQUIRED', 'An access token is required', 401);
    },
  };
  const app = Fastify();
  await registerAdminRoutes(app, { admin, auth });
  await registerSimulationRoutes(app, { auth, simulation });
  return app;
}

const adminHeaders = { authorization: 'Bearer admin-token' };

describe('admin and simulation API with real PostgreSQL and Redis service setup', () => {
  it('authenticates administrators and serves invites, redacted reads, enforcement, and audits', async () => {
    if (pool === undefined) throw new Error('PostgreSQL was not started');
    const app = await buildApi();
    try {
      expect((await app.inject({ method: 'GET', url: '/api/v1/admin/session' })).statusCode).toBe(
        401,
      );
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/v1/admin/session',
            headers: { authorization: 'Bearer player-token' },
          })
        ).statusCode,
      ).toBe(403);

      const session = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/session',
        headers: adminHeaders,
      });
      expect(session.statusCode).toBe(200);
      expect(session.json()).toMatchObject({ id: IDS.accounts[0], role: 'administrator' });

      const rounds = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/rounds?limit=100',
        headers: adminHeaders,
      });
      expect(rounds.json().rounds[0]).toMatchObject({
        id: IDS.round,
        environment: 'development',
        participantCount: 2,
      });

      const created = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/rounds/${IDS.round}/invites`,
        headers: adminHeaders,
        payload: {
          expiresAt: new Date(NOW.getTime() + 86_400_000).toISOString(),
          label: 'Operations',
          maxUses: 5,
        },
      });
      expect(created.statusCode).toBe(201);
      const invite = created.json<{ id: string }>();
      const listed = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/rounds/${IDS.round}/invites`,
        headers: adminHeaders,
      });
      expect(listed.json().invites).toHaveLength(1);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/admin/rounds/${IDS.round}/invites/${invite.id}/revocation`,
            headers: adminHeaders,
            payload: { reason: '' },
          })
        ).statusCode,
      ).toBe(400);
      const revoked = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/rounds/${IDS.round}/invites/${invite.id}/revocation`,
        headers: adminHeaders,
        payload: { reason: 'unsafe at latitude=37.7749' },
      });
      expect(revoked.json().revokedAt).toBeTypeOf('string');

      const incidents = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/abuse-reports?limit=100',
        headers: adminHeaders,
      });
      expect(incidents.json().reports[0].description).toBe('reported at [location redacted]');

      const suspended = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/players/${IDS.players[2]}/moderation-actions`,
        headers: adminHeaders,
        payload: { action: 'suspend', reason: 'safety review' },
      });
      expect(suspended.statusCode).toBe(200);
      const dismissed = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/players/${IDS.players[2]}/moderation-actions`,
        headers: adminHeaders,
        payload: { action: 'dismiss_report', reportId: IDS.report, reason: 'reviewed evidence' },
      });
      expect(dismissed.statusCode).toBe(200);

      const events = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/rounds/${IDS.round}/events?view=redacted&limit=100`,
        headers: adminHeaders,
      });
      expect(events.json().events[0]).toMatchObject({ locationDetail: 'redacted' });
      expect(events.json().events[0]).not.toHaveProperty('payload');

      const forfeited = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/rounds/${IDS.round}/players/${IDS.players[1]}/forfeitures`,
        headers: adminHeaders,
        payload: { reason: 'administrator decision' },
      });
      expect(forfeited.statusCode).toBe(204);

      const audits = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/audit-events?limit=100',
        headers: adminHeaders,
      });
      expect(
        audits
          .json()
          .events.some(({ action }: { action: string }) => action === 'moderation.forfeit'),
      ).toBe(true);
      expect(audits.json().events[0]).not.toHaveProperty('actorId');
      expect(audits.json().events[0]).not.toHaveProperty('subjectId');

      const persisted = await pool.query<{ context: string }>(
        'SELECT redacted_context::text AS context FROM security_audits ORDER BY occurred_at',
      );
      expect(persisted.rows.map(({ context }) => context).join(' ')).not.toContain('37.7749');
    } finally {
      await app.close();
    }
  });

  it('persists deterministic simulation controls without enrolling simulated participants', async () => {
    if (pool === undefined) throw new Error('PostgreSQL was not started');
    const app = await buildApi();
    try {
      const initial = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/development/rounds/${IDS.round}/simulation`,
        headers: adminHeaders,
      });
      expect(initial.json()).toMatchObject({ roundId: IDS.round, seed: 0, participants: [] });

      const seeded = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/development/rounds/${IDS.round}/simulation/seed`,
        headers: adminHeaders,
        payload: { seed: 42 },
      });
      expect(seeded.json().seed).toBe(42);

      const added = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/development/rounds/${IDS.round}/simulated-participants`,
        headers: adminHeaders,
        payload: { displayName: 'Simulated One', initialState: 'survivor', zone: 'North field' },
      });
      expect(added.statusCode).toBe(201);
      expect(added.json()).toMatchObject({ simulated: true, zone: 'North field' });
      expect(added.json()).not.toHaveProperty('northMeters');
      expect(added.json()).not.toHaveProperty('eastMeters');

      const moved = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/development/rounds/${IDS.round}/simulated-participants/${added.json().id}/movements`,
        headers: adminHeaders,
        payload: { direction: 'north', stepMeters: 25, reason: 'move from 37.7749,-122.4194' },
      });
      expect(moved.statusCode).toBe(200);
      expect(moved.json().lastMovedAt).toBe(initial.json().now);

      const advanced = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/development/rounds/${IDS.round}/simulation/clock-advancements`,
        headers: adminHeaders,
        payload: { milliseconds: 60_000 },
      });
      expect(new Date(advanced.json().now).getTime() - new Date(initial.json().now).getTime()).toBe(
        60_000,
      );

      const realParticipants = await pool.query<{ count: number }>(
        'SELECT COUNT(*)::integer AS count FROM round_participants WHERE round_id = $1',
        [IDS.round],
      );
      expect(realParticipants.rows[0]?.count).toBe(2);
      const contexts = await pool.query<{ context: string }>(
        `SELECT redacted_context::text AS context
         FROM security_audits
         WHERE action = 'simulation.participant_moved'`,
      );
      expect(contexts.rows[0]?.context).not.toContain('37.7749');
    } finally {
      await app.close();
    }
  });

  it('keeps development controls unavailable in a production repository', async () => {
    if (pool === undefined) throw new Error('PostgreSQL was not started');
    const app = await buildApi('production');
    try {
      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/development/rounds/${IDS.round}/simulation`,
        headers: adminHeaders,
      });
      expect(response.statusCode).toBe(404);
      const added = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/development/rounds/${IDS.round}/simulated-participants`,
        headers: adminHeaders,
        payload: { displayName: 'Blocked Sim', initialState: 'survivor', zone: 'North field' },
      });
      expect(added.statusCode).toBe(404);
      const participants = await pool.query<{ count: number }>(
        'SELECT COUNT(*)::integer AS count FROM round_participants WHERE round_id = $1',
        [IDS.round],
      );
      expect(participants.rows[0]?.count).toBe(2);
    } finally {
      await app.close();
    }
  });
});
