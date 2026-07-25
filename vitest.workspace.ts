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
]);
