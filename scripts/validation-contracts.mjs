import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CHROME_EXECUTABLE_PATH =
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export const VALIDATION_CONTRACTS = {
  integration: {
    argv: [
      'exec',
      'vitest',
      'run',
      '--config',
      'apps/api/vitest.integration.config.ts',
      '--passWithNoTests=false',
    ],
    cwd: '.',
    executable: 'pnpm',
    services: ['postgres', 'redis'],
  },
  'end-to-end': {
    argv: ['exec', 'playwright', 'test', '--config', 'apps/admin/playwright.config.ts'],
    browserExecutable: CHROME_EXECUTABLE_PATH,
    cwd: '.',
    executable: 'pnpm',
  },
  'load-smoke': {
    argv: ['--filter', '@zombio/load', 'exec', 'tsx', 'src/service-cli.ts', 'smoke'],
    cwd: '.',
    executable: 'pnpm',
  },
  'load-benchmark': {
    argv: ['--filter', '@zombio/load', 'exec', 'tsx', 'src/service-cli.ts', 'benchmark'],
    cwd: '.',
    executable: 'pnpm',
  },
  'office-pilot-integration': {
    argv: [
      'exec',
      'vitest',
      'run',
      '--config',
      'apps/api/vitest.integration.config.ts',
      'apps/api/test/integration/office-pilot',
      '--passWithNoTests=false',
    ],
    cwd: '.',
    executable: 'pnpm',
    services: ['postgres', 'redis'],
  },
};

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export function runValidationEntrypoint(name, arguments_) {
  const contract = VALIDATION_CONTRACTS[name];
  if (contract === undefined) {
    throw new Error(`Unknown validation contract: ${name}`);
  }

  if (arguments_.length === 1 && arguments_[0] === '--check-contract') {
    process.stdout.write(`${JSON.stringify({ name, schemaVersion: 1, ...contract })}\n`);
    return;
  }
  if (arguments_.length > 0) {
    throw new Error(`Usage: ${name} [--check-contract]`);
  }

  const environment = { ...process.env };
  if (name === 'end-to-end') {
    environment.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = CHROME_EXECUTABLE_PATH;
    environment.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1';
  }

  const result = spawnSync(contract.executable, contract.argv, {
    cwd: repoRoot,
    env: environment,
    stdio: 'inherit',
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  process.exitCode = result.status ?? 1;
}
