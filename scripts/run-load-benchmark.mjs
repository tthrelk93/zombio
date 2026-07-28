import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

import { runValidationEntrypoint } from './validation-contracts.mjs';

const arguments_ = process.argv.slice(2);
if (arguments_.length === 1 && arguments_[0] === '--check-contract') {
  runValidationEntrypoint('load-benchmark', arguments_);
} else if (arguments_.length === 0) {
  const result = spawnSync(
    'pnpm',
    ['--filter', '@zombio/load', 'exec', 'tsx', 'src/service-cli.ts', 'benchmark'],
    {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: process.env,
      stdio: 'inherit',
    },
  );
  if (result.error !== undefined) throw result.error;
  process.exitCode = result.status ?? 1;
} else {
  throw new Error('Usage: load-benchmark [--check-contract]');
}
