import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApi } from '../../../src/app';
import {
  createApiComposition,
  type ApiComposition,
  type ApiCompositionConfig,
} from '../../../src/composition';

const { Pool } = pg;
let services: RealServiceEnvironment | undefined;
let composition: ApiComposition | undefined;
let app: Awaited<ReturnType<typeof buildApi>> | undefined;

const configFor = (environment: RealServiceEnvironment): ApiCompositionConfig => ({
  accessTokenKey: new Uint8Array(32).fill(1),
  administratorAccountIds: [],
  databaseUrl: environment.databaseUrl,
  eligibilityTokenKey: new Uint8Array(32).fill(2),
  environment: 'development',
  host: '127.0.0.1',
  policy: {
    adultEligibilityVersion: 'adult-v1',
    privacyVersion: '2026-01',
    termsVersion: '2026-01',
  },
  port: 0,
  pushTokenKey: new Uint8Array(32).fill(3),
  redisUrl: environment.redisUrl,
  timerPollMs: 250,
});

beforeAll(async () => {
  services = await startRealServiceEnvironment();
  composition = await createApiComposition(configFor(services), { startWorkers: false });
  app = await buildApi({ composition });
});

afterAll(async () => {
  await app?.close();
  await composition?.close();
  await services?.stop();
});

async function createPlayer(email: string, displayName: string) {
  if (app === undefined) throw new Error('API was not started');
  const proofResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/adult-eligibility-proofs',
    payload: { dateOfBirth: '1990-01-01' },
  });
  expect(proofResponse.statusCode).toBe(200);
  const proof = proofResponse.json<{ adultEligibilityToken: string }>();
  const accountResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/accounts',
    payload: {
      adultEligibilityToken: proof.adultEligibilityToken,
      consent: {
        locationProcessingAcceptedAt: new Date().toISOString(),
        privacyVersion: '2026-01',
        termsVersion: '2026-01',
      },
      displayName,
      email,
      password: 'composition-test-password',
    },
  });
  expect(accountResponse.statusCode).toBe(201);
  const account = accountResponse.json<{ id: string }>();
  const sessionResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/sessions',
    payload: {
      deviceId: crypto.randomUUID(),
      email,
      password: 'composition-test-password',
    },
  });
  expect(sessionResponse.statusCode).toBe(200);
  const session = sessionResponse.json<{ accessToken: string }>();
  return { account, authorization: `Bearer ${session.accessToken}` };
}

describe('composed API vertical slice with real PostgreSQL and Redis', () => {
  it('connects registration, consent, sessions, reporting, blocking, and deletion', async () => {
    if (app === undefined || services === undefined) throw new Error('API was not started');
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok', version: '0.1.0' });

    const first = await createPlayer('first-composition@example.test', 'First Player');
    const second = await createPlayer('second-composition@example.test', 'Second Player');
    const pool = new Pool({ connectionString: services.databaseUrl, max: 1 });
    try {
      const player = await pool.query<{ id: string }>(
        'SELECT id FROM players WHERE account_id = $1',
        [second.account.id],
      );
      const secondPlayerId = player.rows[0]?.id;
      if (secondPlayerId === undefined) throw new Error('Second player was not persisted');

      const report = await app.inject({
        method: 'POST',
        url: '/api/v1/abuse-reports',
        headers: { authorization: first.authorization },
        payload: {
          category: 'unsafe_behavior',
          description: 'Composition boundary report',
          idempotencyKey: 'composition-report-0001',
          reportedPlayerId: secondPlayerId,
          roundId: null,
        },
      });
      expect(report.statusCode).toBe(201);
      expect(report.json()).toMatchObject({ reportId: expect.any(String) });

      const block = await app.inject({
        method: 'POST',
        url: '/api/v1/safety/blocks',
        headers: { authorization: first.authorization },
        payload: {
          blockedPlayerId: secondPlayerId,
          idempotencyKey: 'composition-block-0001',
        },
      });
      expect(block.statusCode).toBe(201);
      expect(block.json()).toMatchObject({
        blockedPlayerId: secondPlayerId,
        blockId: expect.any(String),
      });

      const deletion = await app.inject({
        method: 'POST',
        url: '/api/v1/me/deletion-requests',
        headers: { authorization: first.authorization },
        payload: { confirmation: 'DELETE' },
      });
      expect(deletion.statusCode).toBe(202);
      expect(deletion.json()).toMatchObject({ effectiveAt: expect.any(String) });
    } finally {
      await pool.end();
    }
  });
});
