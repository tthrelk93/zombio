import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  {
    test: {
      name: 'unit',
      include: ['packages/**/test/**/*.test.ts', 'apps/**/test/**/*.test.ts'],
      exclude: ['**/*.integration.test.ts', '**/*.e2e.test.ts'],
      environment: 'node',
    },
  },
  {
    test: {
      name: 'integration',
      include: ['**/*.integration.test.ts'],
      environment: 'node',
      testTimeout: 30_000,
    },
  },
]);
