# Production deployment and verification

## Target boundary

`render.yaml` declares these Oregon services:

- one public API;
- one paid PostgreSQL database;
- one private Redis for raw location and alert-throttle keys;
- one private Redis for timers and other runtime coordination;
- separate deletion and security-audit cron jobs; and
- static admin and public clients.

The Redis containers have no disk declaration, `appendonly no`, and `save ""`.
Each uses a separate generated password. The production API starts a local
command router that accepts only the known key prefixes. It sends
`zombio:location:v1:*` and `zombio:alert-throttle:v1:*` to the location service,
sends `zombio:game-runtime:v1:*` to the runtime service, checks both for health,
and rejects unknown or mixed-key commands.

The paid database plan is declared in source. The actual PITR state is provider
state, so the Render record must prove that it is enabled. Do not infer PITR
from a successful database connection.

## Before any provider change

Use the exact commit intended for the pilot. Confirm the worktree is clean and
run the repository validation entrypoints. At minimum:

```sh
pnpm install --frozen-lockfile --prefer-offline
node scripts/check-validation-contract.mjs
node scripts/run-integration.mjs
node scripts/run-e2e.mjs
node scripts/run-load-smoke.mjs
```

The benchmark is a separate release gate:

```sh
node scripts/run-load-benchmark.mjs
```

Store machine-readable reports outside the checkout. The load gate requires
both profiles, zero errors, zero game-rule violations, zero coordinate-retention
violations, and p95 at or below 500 ms. The benchmark remains the sealed 10,000
enrolled and 2,000 active profile.

Obtain a time-bounded authorization record naming the operator, second
reviewer, commit, provider project, and allowed action. Stop if the source
commit or requested action differs.

## Database migration and runtime roles

Render runs `scripts/pilot-ops/predeploy.mjs` before starting the API. It uses
the owner connection only to apply forward migrations and provision three login
roles:

- `zombio_app` for the API;
- `zombio_deletion_worker` for the deletion cron; and
- `zombio_audit_retention` for the audit-retention cron.

The API start script removes `ZOMBIO_MIGRATION_DATABASE_URL` before starting
Node. The production composition also passes `runMigrations: false`. A startup
that can migrate is a failed deployment check even if no migration happened.

The pre-deploy step requires
`process_pending_account_deletions(integer)` to exist and grants only its
execution to the deletion identity. The retention identity already owns and
executes `purge_expired_security_audits()`. Do not substitute the owner or API
credential when a cron credential fails.

## HTTP boundary

Set `ZOMBIO_CORS_ALLOWED_ORIGINS` to the exact HTTPS admin and public origins.
No wildcard, path, or HTTP origin is accepted. Requests without an Origin
header remain valid for native apps.

Set `ZOMBIO_TRUSTED_PROXY_ADDRESSES` to the observed Render ingress IP or CIDR
ranges. The API rejects hostnames in this setting. Rate limits use the client
address only after Fastify has validated the forwarding proxy against that
list.

The API disables framework request logging. Operational logs contain fixed
event, operation, outcome, route-group, and status-class fields. They do not
contain bodies, headers, tokens, email addresses, report text, invite codes, or
coordinates. Prometheus metrics use fixed route groups and status classes.
`/internal/metrics` returns 404 unless the caller supplies the separate metrics
bearer token.

## Render verification

After an authorized operator applies the declaration with the approved
idempotency key, read the provider state back before continuing. Verify:

- all services are in Oregon and automatic deployment is off;
- exactly one API is serving the approved commit;
- both Redis services are private, distinct, diskless, and have no snapshot or
  append-only persistence;
- PostgreSQL is on a paid plan and PITR is enabled;
- the pre-deploy migration completed before the API started;
- the API process does not receive the owner URL;
- the deletion and retention jobs use their named restricted roles; and
- both static clients point at the approved API origin.

Turn the observation into a normalized Render rollout record. Keep the raw
provider export outside source control.

## Rollback

Automatic deployment stays off. To roll application code back, select a
previously verified commit and repeat the authorization, dry-run, deployment,
and verification records. Database migrations are forward-only; do not run a
down migration. If the current schema cannot serve the prior application,
contain traffic and prepare a forward repair.

Redis is intentionally disposable. Replacing either Redis loses transient
coordinates, timers, and resumable runtime state. Stop coordinate ingress,
replace the service, reconcile from PostgreSQL, and require players to resume
through the normal UI. Do not restore Redis from a snapshot.
