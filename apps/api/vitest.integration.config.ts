import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'api-integration',
    environment: 'node',
    fileParallelism: false,
    hookTimeout: 180_000,
    include: ['test/integration/**/*.test.ts', 'test/validation-contract/**/*.test.ts'],
    testTimeout: 180_000,
  },
});
