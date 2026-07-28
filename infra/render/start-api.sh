#!/bin/sh
set -eu

# The owner URL exists only so Render's pre-deploy process can migrate and
# provision restricted login roles. Never pass it to the API process.
unset ZOMBIO_MIGRATION_DATABASE_URL
unset ZOMBIO_DELETION_DATABASE_PASSWORD
unset ZOMBIO_RETENTION_DATABASE_PASSWORD

exec pnpm --filter @zombio/api exec tsx src/observability/production-server.ts
