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
const apiPackage = await readJson('apps/api/package.json');
const publicPackage = await readJson('apps/public/package.json');
const workspace = await readFile(new URL('../vitest.workspace.ts', import.meta.url), 'utf8');
const eslintConfig = await readFile(new URL('../eslint.config.mjs', import.meta.url), 'utf8');

const namedProjectScripts = [
  'check:validation-contract',
  'test:unit',
  'test:api',
  'test:game-engine',
  'test:load',
  'test:location',
  'test:notifications',
  'test:policy',
  'test:public',
];
for (const script of namedProjectScripts) {
  if (typeof rootPackage.scripts?.[script] !== 'string') {
    fail(`missing root script ${script}`);
  }
}
if (rootPackage.scripts['test:unit'].includes('--project policy')) {
  fail('test:unit must not discover the separately invoked policy project');
}
for (const script of ['format', 'format:check', 'lint']) {
  if (!rootPackage.scripts[script].split(/\s+/u).includes('scripts')) {
    fail(`${script} must cover provider-owned scripts`);
  }
}
if (
  !eslintConfig.includes("files: ['scripts/**/*.mjs']") ||
  !eslintConfig.includes("process: 'readonly'")
) {
  fail('ESLint must declare Node globals for provider-owned scripts');
}

for (const script of ['test:pilot-contracts', 'test:pilot-deployment']) {
  if (!rootPackage.scripts?.[script]?.includes('--passWithNoTests=false')) {
    fail(`${script} must explicitly reject zero-test collection`);
  }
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
for (const [dependency, version] of [
  ['@simplewebauthn/server', apiPackage.dependencies?.['@simplewebauthn/server']],
  ['resend', apiPackage.dependencies?.resend],
  ['@simplewebauthn/browser', adminPackage.dependencies?.['@simplewebauthn/browser']],
]) {
  assertExactVersion(version, `${dependency} dependency`);
}
if (publicPackage.name !== '@zombio/public' || publicPackage.private !== true) {
  fail('the public client must be a private workspace package');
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
  'pilot-contracts',
  'pilot-deployment',
  'public',
]) {
  if (!workspace.includes(`name: '${name}'`)) {
    fail(`missing named Vitest project ${name}`);
  }
}
const policyProviderCanaries = {
  api: 'apps/api/src/modules/location/contracts.test.ts',
  database: 'packages/database/test/migration.test.ts',
  load: 'tools/load/test/service-cli-dispatch.test.ts',
  location: 'packages/location/test/canary.test.ts',
  mobile: 'apps/mobile/test/config.test.ts',
  notifications: 'packages/notifications/test/canary.test.ts',
  shared: 'scripts/validation-contract-canaries/policy.test.ts',
};
if (
  !workspace.includes(
    "include: ['tests/policy/**/*.test.ts', ...Object.values(POLICY_PROVIDER_CANARIES)]",
  )
) {
  fail('the policy project must map tests/policy and the explicit provider canaries');
}
for (const [provider, relativePath] of Object.entries(policyProviderCanaries)) {
  if (!workspace.includes(`${provider}: '${relativePath}'`)) {
    fail(`the policy project is missing the ${provider} provider mapping`);
  }
  await access(new URL(`../${relativePath}`, import.meta.url), constants.R_OK);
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
  'apps/public/index.html',
  'apps/public/package.json',
  'apps/public/tsconfig.json',
  'apps/public/vite.config.ts',
  'apps/public/vitest.config.ts',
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
  'tools/load/test/operational-events.test.ts',
  'tools/load/test/service-cli-dispatch.test.ts',
  'apps/api/src/modules/location/location-data-policy.test.ts',
  'apps/api/src/operational-events.test.ts',
  'apps/api/test/integration/policy-runtime/location-policy.test.ts',
  'packages/contracts/src/operational-events.ts',
  'packages/contracts/src/passkeys.ts',
  'packages/contracts/src/pilot.ts',
  'packages/database/migrations/0002_game_deadlines_outcomes.sql',
  'packages/database/migrations/0003_general_invitations.sql',
  'packages/database/migrations/0004_admin_passkeys.sql',
  'packages/database/migrations/0005_deletion_retention.sql',
  'scripts/run-office-pilot-integration.mjs',
  'tests/office-pilot/contracts/admin/contract.test.ts',
  'tests/office-pilot/contracts/mobile/contract.test.ts',
  'tests/office-pilot/contracts/notifications/contract.test.ts',
  'tests/office-pilot/contracts/public/contract.test.ts',
  'tests/office-pilot/contracts/server/contract.test.ts',
  'tests/office-pilot/contracts/tsconfig.json',
  'tests/office-pilot/deployment/canary.test.ts',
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
  'office-pilot-integration': 'scripts/run-office-pilot-integration.mjs',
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

for (const name of ['integration', 'office-pilot-integration']) {
  const argv = VALIDATION_CONTRACTS[name]?.argv ?? [];
  if (!argv.includes('--passWithNoTests=false')) {
    fail(`${name} must explicitly reject zero-test collection`);
  }
}

const expectedLoadDispatch = {
  'load-smoke': ['--filter', '@zombio/load', 'exec', 'tsx', 'src/service-cli.ts', 'smoke'],
  'load-benchmark': ['--filter', '@zombio/load', 'exec', 'tsx', 'src/service-cli.ts', 'benchmark'],
};
for (const [name, argv] of Object.entries(expectedLoadDispatch)) {
  if (JSON.stringify(VALIDATION_CONTRACTS[name]?.argv) !== JSON.stringify(argv)) {
    fail(`${name} must dispatch the real-service service-cli.ts profile`);
  }
}
const benchmarkWrapper = await readFile(
  new URL('../scripts/run-load-benchmark.mjs', import.meta.url),
  'utf8',
);
if (
  !benchmarkWrapper.includes("runValidationEntrypoint('load-benchmark', process.argv.slice(2))") ||
  /--players|--active|--duration-seconds|--p95-budget-ms/u.test(benchmarkWrapper)
) {
  fail('the benchmark wrapper must remain argument-free and dispatch its sealed profile');
}
const loadPackage = await readJson('tools/load/package.json');
for (const profile of ['smoke', 'benchmark']) {
  if (loadPackage.scripts?.[profile] !== `tsx src/service-cli.ts ${profile}`) {
    fail(`the load ${profile} package script must use service-cli.ts`);
  }
}
const loadConfig = await readFile(new URL('../tools/load/src/config.ts', import.meta.url), 'utf8');
for (const sealedValue of [
  'enrolledPlayers: 10_000',
  'activePlayers: 2_000',
  'durationSeconds: 1_800',
  'p95BudgetMs: 500',
]) {
  if (!loadConfig.includes(sealedValue)) {
    fail(`the benchmark profile is missing ${sealedValue}`);
  }
}
const serviceCli = await readFile(
  new URL('../tools/load/src/service-cli.ts', import.meta.url),
  'utf8',
);
if (
  !serviceCli.includes('resolveServiceLoadDispatch(argv)') ||
  !serviceCli.includes('runServiceLoad(configuration)')
) {
  fail('the service CLI dispatch canary is not on the real-service execution path');
}
const serviceDriver = await readFile(
  new URL('../tools/load/src/service-driver.ts', import.meta.url),
  'utf8',
);
for (const zeroLimit of [
  'metricReport.errors === 0',
  'ruleViolations === 0',
  'retentionViolations === 0',
  'p95BudgetPassed',
]) {
  if (!serviceDriver.includes(zeroLimit)) {
    fail(`the real-service acceptance profile is missing ${zeroLimit}`);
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

const migrationFiles = [
  '0001_platform.sql',
  '0002_game_deadlines_outcomes.sql',
  '0003_general_invitations.sql',
  '0004_admin_passkeys.sql',
  '0005_deletion_retention.sql',
];
const migrations = await Promise.all(
  migrationFiles.map((name) =>
    readFile(new URL(`../packages/database/migrations/${name}`, import.meta.url), 'utf8'),
  ),
);
const migration = migrations.join('\n');
const migrationDefinitions = migration.replace(/'(?:''|[^'])*'/gu, "''");
if (/\b(latitude|longitude|coordinates?|geohash)\s+[a-z]/i.test(migrationDefinitions)) {
  fail('the PostgreSQL schema contains a precise-coordinate column');
}
const auditPurgeFunction = `CREATE FUNCTION purge_expired_security_audits()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  deleted_count bigint;
BEGIN
  PERFORM set_config('zombio.audit_retention', 'enabled', true);
  DELETE FROM public.security_audits
  WHERE occurred_at < clock_timestamp() - interval '30 days';
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;`;
if (!migration.includes(auditPurgeFunction)) {
  fail('the exact 30-day security-audit purge function changed');
}
const pilotContracts = await readFile(
  new URL('../packages/contracts/src/pilot.ts', import.meta.url),
  'utf8',
);
if (!pilotContracts.includes("'security-audits'") || !migration.includes('maintenance_runs')) {
  fail('office-pilot retention must include a scheduled security-audit maintenance command');
}

for (const relativePath of [
  'apps/api/src/composition/runtime.ts',
  'tools/load/src/cli.ts',
  'tools/load/src/service-cli.ts',
]) {
  const source = await readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  if (/String\(error\)|error\.stack|error\.message|\$\{message\}/u.test(source)) {
    fail(`${relativePath} must not send exception text to an operational sink`);
  }
}

process.stdout.write('Validation contract is complete.\n');
