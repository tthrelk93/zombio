import { access, readFile } from 'node:fs/promises';

const requiredFiles = [
  'pnpm-lock.yaml',
  'packages/contracts/src/rest.ts',
  'packages/contracts/src/websocket.ts',
  'packages/database/migrations/0001_foundation.up.sql',
  'packages/test-support/src/clock.ts',
  'apps/mobile/app.config.ts',
  'docker-compose.yml',
  'infra/caddy/Caddyfile',
];

for (const file of requiredFiles) {
  await access(new URL(`../${file}`, import.meta.url));
}

const workspace = await readFile(
  new URL('../pnpm-workspace.yaml', import.meta.url),
  'utf8',
);
if (!workspace.includes('allowBuilds:')) {
  throw new Error('pnpm build-script policy is not frozen');
}

const constants = await readFile(
  new URL('../packages/contracts/src/constants.ts', import.meta.url),
  'utf8',
);
for (const expected of ['9.144', '60_000', '30 * 60_000', '60 * 60_000']) {
  if (!constants.includes(expected)) {
    throw new Error(`Missing sealed game constant ${expected}`);
  }
}

console.log(
  'Foundation files, dependency policy, and sealed constants are present.',
);
