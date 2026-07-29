import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import net from 'node:net';

import { expect, test } from '@playwright/test';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';

import { buildApi } from '../../apps/api/src/app';
import {
  createApiComposition,
  type ApiComposition,
  type ApiCompositionConfig,
} from '../../apps/api/src/composition';
import { Argon2idPasswordHasher } from '../../apps/api/src/modules/auth';
import { createPostgresPasskeyRepository } from '../../packages/database/src/repositories/passkeys';

const repoRoot = process.cwd();
const requireFromApi = createRequire(`${repoRoot}/apps/api/package.json`);
const { Pool } = requireFromApi('pg');
const ADMIN_ACCOUNT_ID = '10000000-0000-4000-8000-000000000001';
const ADMIN_PLAYER_ID = '20000000-0000-4000-8000-000000000001';
const ROUND_ID = '40000000-0000-4000-8000-000000000001';
const ADMIN_EMAIL = 'admin-e2e@example.test';
const ADMIN_PASSWORD = 'e2e-administrator-password';

let services: RealServiceEnvironment | undefined;
let composition: ApiComposition | undefined;
let app: Awaited<ReturnType<typeof buildApi>> | undefined;
let vite: ChildProcess | undefined;
let adminUrl = '';
let bootstrapSecret = '';

function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate an isolated port'));
        return;
      }
      server.close((error) => (error === undefined ? resolve(address.port) : reject(error)));
    });
  });
}

async function awaitHttp(url: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}`);
}

async function seedAdministrator(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  try {
    const passwordHash = await new Argon2idPasswordHasher().hash(ADMIN_PASSWORD);
    await pool.query(
      `INSERT INTO accounts (id, email, password_hash, status)
       VALUES ($1, $2, $3, 'active')`,
      [ADMIN_ACCOUNT_ID, ADMIN_EMAIL, passwordHash],
    );
    await pool.query(
      `INSERT INTO players (id, account_id, display_name)
       VALUES ($1, $2, 'E2E Administrator')`,
      [ADMIN_PLAYER_ID, ADMIN_ACCOUNT_ID],
    );
    await pool.query(
      `INSERT INTO account_consents
         (account_id, terms_version, privacy_version, location_processing_accepted_at)
       VALUES ($1, '2026-01', '2026-01', clock_timestamp())`,
      [ADMIN_ACCOUNT_ID],
    );
    await pool.query(
      `INSERT INTO adult_eligibility_decisions
         (account_id, status, policy_version, attested_at)
       VALUES ($1, 'eligible', 'adult-v1', clock_timestamp())`,
      [ADMIN_ACCOUNT_ID],
    );
    await pool.query(
      `INSERT INTO rounds (id, name, status, starts_at)
       VALUES ($1, 'E2E development round', 'scheduled', clock_timestamp() + interval '1 hour')`,
      [ROUND_ID],
    );
    const bootstrap = await createPostgresPasskeyRepository(pool).issueBootstrapSecret({
      expiresAt: new Date(Date.now() + 60 * 60_000),
      now: new Date(),
    });
    bootstrapSecret = bootstrap.secret;
  } finally {
    await pool.end();
  }
}

test.beforeAll(async () => {
  services = await startRealServiceEnvironment();
  const vitePort = await availablePort();
  adminUrl = `http://127.0.0.1:${vitePort}`;
  const config: ApiCompositionConfig = {
    accessTokenKey: new Uint8Array(32).fill(1),
    administratorAccountIds: [ADMIN_ACCOUNT_ID],
    databaseUrl: services.databaseUrl,
    eligibilityTokenKey: new Uint8Array(32).fill(2),
    environment: 'development',
    host: '127.0.0.1',
    locationRedisUrl: services.redisUrl,
    policy: {
      adultEligibilityVersion: 'adult-v1',
      privacyVersion: '2026-01',
      termsVersion: '2026-01',
    },
    port: 0,
    pushTokenKey: new Uint8Array(32).fill(3),
    redisUrl: services.redisUrl,
    runtime: {
      adminBaseUrl: adminUrl,
      apiBaseUrl: 'http://127.0.0.1:3000',
      environment: 'development',
      minimumSupportedAppVersion: '0.1.0',
      publicBaseUrl: 'http://127.0.0.1:4173',
    },
    runtimeRedisUrl: services.redisUrl,
    timerPollMs: 250,
  };
  composition = await createApiComposition(config, { startWorkers: false });
  await seedAdministrator(services.databaseUrl);
  app = await buildApi({ composition });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const apiAddress = app.server.address();
  if (apiAddress === null || typeof apiAddress === 'string') {
    throw new Error('API did not bind an isolated TCP port');
  }
  const apiUrl = `http://127.0.0.1:${apiAddress.port}`;
  vite = spawn(
    process.execPath,
    [
      'scripts/support/run-admin.mjs',
      '--host',
      '127.0.0.1',
      '--port',
      String(vitePort),
      '--strictPort',
    ],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        VITE_API_BASE_URL: apiUrl,
        VITE_ZOMBIO_DEVELOPMENT_TOOLS: 'enabled',
      },
      stdio: 'ignore',
    },
  );
  await awaitHttp(adminUrl);
});

test.afterAll(async () => {
  if (vite !== undefined && vite.exitCode === null) {
    vite.kill('SIGTERM');
    await new Promise<void>((resolve) => vite?.once('exit', () => resolve()));
  }
  await app?.close();
  await composition?.close();
  await services?.stop();
});

test('runs the administrator simulation client against the composed real-service API', async ({
  page,
}) => {
  const webauthn = await page.context().newCDPSession(page);
  await webauthn.send('WebAuthn.enable');
  const { authenticatorId } = await webauthn.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      automaticPresenceSimulation: true,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      protocol: 'ctap2',
      transport: 'internal',
    },
  });
  await page.goto(adminUrl);
  await expect(page.getByRole('heading', { name: 'Administrator sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Verify your passkey' })).toBeVisible();
  await page.getByLabel('Single-use bootstrap secret').fill(bootstrapSecret);
  await page.getByRole('button', { name: 'Register passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Round control' })).toBeVisible();
  await expect(page.getByRole('option', { name: /E2E development round/u })).toHaveCount(1);

  await page.getByRole('button', { name: 'Simulation' }).click();
  await expect(page.getByRole('heading', { name: 'Clock' })).toBeVisible();
  await page.getByLabel('Display name').fill('E2E Walker');
  await page.getByLabel('Development zone').fill('sealed-browser-zone');
  await page.getByRole('button', { name: 'Add simulated participant' }).click();
  await expect(page.getByText('E2E Walker')).toBeVisible();
  await webauthn.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
  await webauthn.send('WebAuthn.disable');
});
