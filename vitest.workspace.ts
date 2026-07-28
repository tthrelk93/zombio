import { fileURLToPath } from 'node:url';

import { defineWorkspace } from 'vitest/config';

const contractsSource = fileURLToPath(
  new URL('./packages/contracts/src/index.ts', import.meta.url),
);
const databaseSource = fileURLToPath(new URL('./packages/database/src/index.ts', import.meta.url));

export const POLICY_PROVIDER_CANARIES = {
  api: 'apps/api/src/modules/location/contracts.test.ts',
  database: 'packages/database/test/migration.test.ts',
  load: 'tools/load/test/service-cli-dispatch.test.ts',
  location: 'packages/location/test/canary.test.ts',
  mobile: 'apps/mobile/test/config.test.ts',
  notifications: 'packages/notifications/test/canary.test.ts',
  shared: 'scripts/validation-contract-canaries/policy.test.ts',
} as const;

export default defineWorkspace([
  {
    resolve: {
      alias: {
        '@zombio/contracts': contractsSource,
        '@zombio/database': databaseSource,
      },
    },
    test: {
      name: 'pilot-contracts',
      root: '.',
      environment: 'node',
      include: ['tests/office-pilot/contracts/**/*.test.ts'],
    },
  },
  {
    resolve: {
      alias: {
        '@zombio/contracts': contractsSource,
      },
    },
    test: {
      name: 'pilot-deployment',
      root: '.',
      environment: 'node',
      include: ['tests/office-pilot/deployment/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'contracts',
      root: 'packages/contracts',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'database',
      root: 'packages/database',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'test-support',
      root: 'packages/test-support',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'game-engine',
      root: 'packages/game-engine',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'api',
      root: 'apps/api',
      environment: 'node',
      include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
      exclude: ['test/validation-contract/**/*.test.ts', 'test/integration/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'location',
      root: 'packages/location',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'notifications',
      root: 'packages/notifications',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'load',
      root: 'tools/load',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    test: {
      name: 'mobile',
      root: 'apps/mobile',
      environment: 'node',
      include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    },
  },
  {
    test: {
      name: 'admin',
      root: 'apps/admin',
      environment: 'jsdom',
      include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    },
  },
  {
    test: {
      name: 'public',
      root: 'apps/public',
      environment: 'jsdom',
      include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    },
  },
  {
    test: {
      name: 'policy',
      root: '.',
      environment: 'node',
      include: ['tests/policy/**/*.test.ts', ...Object.values(POLICY_PROVIDER_CANARIES)],
    },
  },
]);
