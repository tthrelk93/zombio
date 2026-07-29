# Incident and recovery procedures

## First response

If location confidentiality, authorization, or deletion behavior is uncertain,
stop coordinate ingress and pilot distribution. Preserve only allowlisted logs
and aggregate metrics. Do not copy request bodies, headers, Redis values,
provider credentials, email addresses, invite codes, report text, or device
coordinates into the incident record.

Record the affected service, commit, time range, fixed event names, aggregate
counts, containment action, operator, and second reviewer. Keep the incident
record outside source control and apply the approved retention period.

## Credential rotation

Rotate one boundary at a time:

1. create a time-bounded authorization record;
2. rotate the provider-side secret;
3. update the matching Render secret reference;
4. restart only the affected service;
5. verify health and a fixed operational event; and
6. revoke the old secret.

Location and runtime Redis passwords are separate. Database owner, API,
deletion, retention, metrics, Expo, and token-signing credentials are also
separate. Do not place a secret value in the rollout record or terminal log.

## PostgreSQL restore

Confirm the requested recovery time and deletion/retention implications before
starting PITR. Restore into an isolated database, then run forward migrations,
completed deletion requests, and retention commands before serving traffic.
Compare aggregate counts and schema migration IDs. The exercise fails if a
deleted account or expired audit record becomes visible again.

Switching the API to a restored database needs a fresh authorization and Render
record. Keep the old database isolated until the reviewer accepts the restore,
then apply the provider retention procedure.

## Redis recovery

Neither Redis service has a recoverable data set. Replace it empty. For a
location Redis incident, stop ingress first and let startup reconciliation
remove any invalid transient records. For runtime Redis, reconcile timers from
PostgreSQL and expect WebSocket clients to reconnect. Never attach a disk,
enable AOF, add `save`, or restore a provider snapshot as an incident shortcut.

## Recovery proof

Repeat integration, browser, load smoke, physical-device stop behavior, Redis
TTL, generic push payload, safety action, and deletion checks after a material
recovery. A successful health endpoint alone proves only that dependencies
responded at that moment.
