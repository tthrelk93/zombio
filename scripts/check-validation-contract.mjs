import { spawnSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CHROME_EXECUTABLE_PATH, VALIDATION_CONTRACTS } from './validation-contracts.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

function fail(message) {
  throw new Error(`Validation contract: ${message}`);
}

async function readJson(relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, new URL('../', import.meta.url)), 'utf8'));
}

function assertExactVersion(version, label) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    fail(`${label} must use an exact version`);
  }
}

const rootPackage = await readJson('package.json');
const mobilePackage = await readJson('apps/mobile/package.json');
const adminPackage = await readJson('apps/admin/package.json');
const workspace = await readFile(new URL('../vitest.workspace.ts', import.meta.url), 'utf8');

const namedProjectScripts = [
  'check:validation-contract',
  'test:unit',
  'test:api',
  'test:game-engine',
  'test:load',
  'test:location',
  'test:notifications',
  'test:policy',
];
for (const script of namedProjectScripts) {
  if (typeof rootPackage.scripts?.[script] !== 'string') {
    fail(`missing root script ${script}`);
  }
  if (rootPackage.scripts[script].includes('--passWithNoTests')) {
    fail(`${script} must fail when its project collects zero tests`);
  }
}
if (rootPackage.scripts['test:unit'].includes('--project policy')) {
  fail('test:unit must not discover the separately invoked policy project');
}
if (rootPackage['markdownlint-cli2']?.config?.['no-multiple-blanks'] !== false) {
  fail('the read-only repository Markdown baseline must have an explicit MD012 exception');
}
if (
  typeof mobilePackage.scripts?.test !== 'string' ||
  typeof adminPackage.scripts?.test !== 'string'
) {
  fail('mobile and admin must provide executable test scripts');
}

for (const [name, version] of Object.entries(rootPackage.devDependencies ?? {})) {
  assertExactVersion(version, `root devDependency ${name}`);
}
for (const dependency of ['@expo/metro-runtime', 'react-dom', 'react-native-web']) {
  assertExactVersion(mobilePackage.dependencies?.[dependency], `mobile dependency ${dependency}`);
}

for (const name of [
  'contracts',
  'database',
  'test-support',
  'game-engine',
  'api',
  'location',
  'notifications',
  'load',
  'mobile',
  'admin',
  'policy',
]) {
  if (!workspace.includes(`name: '${name}'`)) {
    fail(`missing named Vitest project ${name}`);
  }
}
if (!workspace.includes("include: ['test/**/*.test.ts', 'src/**/*.test.ts']")) {
  fail('the API unit project must discover tests below both test/ and src/');
}
for (const excludedSuite of [
  'test/validation-contract/**/*.test.ts',
  'test/integration/**/*.test.ts',
]) {
  if (!workspace.includes(excludedSuite)) {
    fail(`the API unit project must exclude ${excludedSuite}`);
  }
}

const requiredFiles = [
  'apps/admin/playwright.config.ts',
  'apps/admin/test/shell.test.tsx',
  'apps/api/src/modules/accounts/contracts.test.ts',
  'apps/api/src/modules/auth/adult-eligibility.test.ts',
  'apps/api/src/modules/auth/adult-eligibility.ts',
  'apps/api/src/modules/location/contracts.test.ts',
  'apps/api/src/modules/notifications/contracts.test.ts',
  'apps/api/src/modules/rounds/contracts.test.ts',
  'apps/api/src/modules/safety/contracts.test.ts',
  'apps/api/test/integration/admin-simulation/canary.test.ts',
  'apps/api/test/integration/game-runtime/canary.test.ts',
  'apps/api/vitest.integration.config.ts',
  'apps/api/test/validation-contract/real-services.test.ts',
  'apps/mobile/src/api.ts',
  'apps/mobile/test/config.test.ts',
  'packages/game-engine/test/canary.test.ts',
  'packages/location/test/canary.test.ts',
  'packages/notifications/test/canary.test.ts',
  'packages/test-support/src/real-services.ts',
  'scripts/validation-contract-canaries/mobile.ts',
  'scripts/validation-contract-canaries/mobile.tsconfig.json',
  'scripts/validation-contract-canaries/policy.test.ts',
  'scripts/validation-contract-canaries/server.ts',
  'scripts/validation-contract-canaries/server.tsconfig.json',
  'tools/load/test/canary.test.ts',
];
for (const relativePath of requiredFiles) {
  await access(new URL(`../${relativePath}`, import.meta.url), constants.R_OK);
}

for (const relativePath of [
  'apps/api/src/modules/auth/adult-eligibility.ts',
  'apps/mobile/src/api.ts',
  'scripts/validation-contract-canaries/mobile.ts',
  'scripts/validation-contract-canaries/server.ts',
]) {
  const source = await readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  if (
    !source.includes('PreRegistrationEligibilityProofRequestSchema') ||
    !source.includes('PreRegistrationEligibilityProofResponseSchema') ||
    !source.includes("from '@zombio/contracts'")
  ) {
    fail(`${relativePath} must consume the preregistration schemas from @zombio/contracts`);
  }
}

const entrypoints = {
  integration: 'scripts/run-integration.mjs',
  'end-to-end': 'scripts/run-e2e.mjs',
  'load-smoke': 'scripts/run-load-smoke.mjs',
  'load-benchmark': 'scripts/run-load-benchmark.mjs',
};
for (const [name, relativePath] of Object.entries(entrypoints)) {
  const result = spawnSync(process.execPath, [relativePath, '--check-contract'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    fail(`${name} contract mode failed: ${result.stderr.trim()}`);
  }
  const observed = JSON.parse(result.stdout);
  const expected = { name, schemaVersion: 1, ...VALIDATION_CONTRACTS[name] };
  if (JSON.stringify(observed) !== JSON.stringify(expected)) {
    fail(`${name} contract mode did not report its sealed command`);
  }
}

const playwrightConfig = await readFile(
  new URL('../apps/admin/playwright.config.ts', import.meta.url),
  'utf8',
);
if (!playwrightConfig.includes(CHROME_EXECUTABLE_PATH)) {
  fail('Playwright must use the sealed system Chrome executable');
}
if (playwrightConfig.includes('playwright install')) {
  fail('validation must not download a Playwright browser');
}

const privacyFiles = [
  'packages/contracts/src/admin.ts',
  'packages/contracts/src/notifications.ts',
  'packages/database/src/schema.ts',
  'packages/test-support/src/fixtures.ts',
];
for (const relativePath of privacyFiles) {
  const source = await readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  if (/\b(latitude|longitude|coordinates?|geohash)\b/i.test(source)) {
    fail(`${relativePath} crosses the precise-coordinate privacy boundary`);
  }
}

const migration = await readFile(
  new URL('../packages/database/migrations/0001_platform.sql', import.meta.url),
  'utf8',
);
if (/\b(latitude|longitude|coordinates?|geohash)\s+[a-z]/i.test(migration)) {
  fail('the PostgreSQL schema contains a precise-coordinate column');
}

process.stdout.write('Validation contract is complete.\n');
