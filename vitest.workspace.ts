import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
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
      include: ['test/**/*.test.ts'],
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
      name: 'policy',
      root: '.',
      environment: 'node',
      include: ['scripts/validation-contract-canaries/policy.test.ts'],
    },
  },
]);
