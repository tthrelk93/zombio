#!/bin/sh
set -eu

pnpm exec tsc -p packages/contracts/tsconfig.json --noEmit
pnpm exec tsc -p packages/database/tsconfig.json --noEmit
pnpm exec tsc -p packages/test-support/tsconfig.json --noEmit
pnpm exec eslint packages/contracts packages/database packages/test-support
pnpm exec vitest run packages/contracts packages/database packages/test-support
(cd apps/mobile && pnpm exec expo config --type public)
docker compose config
