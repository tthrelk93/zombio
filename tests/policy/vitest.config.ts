import { fileURLToPath } from 'node:url';

import { defineProject } from 'vitest/config';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineProject({
  root: repoRoot,
  test: {
    name: 'policy',
    environment: 'node',
    include: ['tests/policy/**/*.test.ts'],
  },
});
