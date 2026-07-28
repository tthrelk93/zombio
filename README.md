# ZombIO

ZombIO is a location-based multiplayer mobile game about a simulated zombie
outbreak. One player begins each round as a zombie, survivors try to remain
uninfected, and the last survivor wins.

Milestone 1 is a private, invitation-only test for adults in the United States.
The API is authoritative for identity, consent, rounds, proximity evidence,
infection state, safety actions, and deletion. PostgreSQL stores durable state.
Redis holds raw location samples for two minutes and coordinates never enter
PostgreSQL. The current boundary and open release gates are in
[`docs/milestone-1/README.md`](docs/milestone-1/README.md).

## Local vertical slice

Use Node 22.18.0, pnpm 11.9.0, Docker Desktop, and the installed system Google
Chrome. Install the exact lockfile before starting services:

```sh
pnpm install --frozen-lockfile --prefer-offline
docker compose up -d postgres redis runtime-redis local-tls
```

Run these processes in separate terminals:

```sh
ZOMBIO_ADMIN_ACCOUNT_IDS=<account-uuid> pnpm exec tsx apps/api/src/server.ts
VITE_API_BASE_URL=https://api.zombio.test:8443 \
  VITE_ZOMBIO_DEVELOPMENT_TOOLS=enabled node scripts/support/run-admin.mjs
EXPO_PUBLIC_API_URL=https://api.zombio.test:8443/api/v1 pnpm dev:mobile
```

Development mode supplies local-only signing and encryption defaults. Set
`ZOMBIO_ACCESS_TOKEN_SECRET`, `ZOMBIO_ELIGIBILITY_TOKEN_SECRET`, and
`ZOMBIO_PUSH_TOKEN_SECRET` explicitly for any shared environment. Production
startup rejects missing secrets. The API applies migrations, waits for Redis,
and starts the game-timer and notification workers. `SIGINT` and `SIGTERM`
close the workers and service connections.

Run the proof suites with Docker Desktop running:

```sh
node scripts/run-integration.mjs
node scripts/run-e2e.mjs
```

The integration suite uses isolated PostgreSQL and Redis containers. The
end-to-end suite adds the recovered admin client and the sealed local Chrome;
each runner tears down what it starts.

## Trusted LAN HTTPS

On the development Mac, map `api.zombio.test` and `admin.zombio.test` to
`127.0.0.1`. For physical devices, map both names to the Mac's private LAN
address through local DNS. Do not point a public DNS record or tunnel at this
test environment.

Caddy creates a local certificate authority in its Docker volume. Export its
root certificate after `local-tls` is healthy:

```sh
docker compose cp local-tls:/data/caddy/pki/authorities/local/root.crt ./zombio-local-root.crt
```

Install and explicitly trust that certificate on each test device. Confirm
`https://api.zombio.test:8443/health` returns `status: ok` from the device
before granting location permission. Keep the Mac and devices on a private
network and restrict port 8443 to that network.

## Development builds and push

Expo Go is not valid for this slice because it cannot prove the shipped
background-location and notification behavior. Use a physical iOS or Android
development build:

```sh
cd apps/mobile
EXPO_PUBLIC_API_URL=https://api.zombio.test:8443/api/v1 \
  pnpm exec expo run:ios --device
EXPO_PUBLIC_API_URL=https://api.zombio.test:8443/api/v1 \
  pnpm exec expo run:android --device
```

For EAS builds, use the `development` profile in `apps/mobile/eas.json` and
configure the real Apple push key and Firebase Cloud Messaging credentials in
the Expo project. Set `EXPO_ACCESS_TOKEN` on the API when Expo push access-token
security is enabled. Use real development-device push tokens; never paste a
token into source, logs, screenshots, or issues. Confirm locked-screen payloads
contain only the generic text defined by the notification package.

## Manual device gate

Automated exports and browser tests do not close the physical-device gate. A
named reviewer must run the
[`physical-device checklist`](docs/milestone-1/physical-device-checklist.md) on
credentialed iOS and Android devices and attach redacted evidence. Record the
build commit, OS versions, service environment, permission sequences,
background behavior, stop transitions, Redis expiry, push payloads, reporting,
suspension, and deletion. Empty checklist boxes mean the release gate remains
open.

The broader game concept and unresolved product decisions remain in
[`docs/product-spec.md`](docs/product-spec.md).

## Production operations gate

PostgreSQL contains the exact 30-day `purge_expired_security_audits()`
function. The production declaration schedules it through the restricted
`zombio_audit_retention` identity. Deployment remains gated until an operator
verifies the Render service, paid PostgreSQL PITR state, cron result, and
redacted rollout records described in
[`docs/office-pilot/operations`](docs/office-pilot/operations/README.md).
