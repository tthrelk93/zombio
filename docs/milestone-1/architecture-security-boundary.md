# Architecture and security boundary

## Current assumption

Milestone 1 is a private, invitation-only US test for adults. Precise location
is necessary only while a participant is in an active round. The server needs
coordinates long enough to make a proximity decision, then needs only the
decision evidence. No player, administrator, notification, log record, or
analytics system needs another player's coordinates.

Repository controls do not certify legal compliance. Counsel and a fresh
Apple and Google platform review are required before broader distribution.

## Production deployment boundary

The office-pilot declaration targets one Oregon API and paid PostgreSQL with
PITR. Raw location and runtime coordination use separate private Redis
services. Both Redis services are diskless, disable AOF and snapshots, and use
separate credentials. A production-only command router enforces the known key
prefix boundary because the shared API composition still accepts one Redis
connection.

Migrations run in Render's pre-deploy phase with the database owner URL. The
API process removes that URL and connects as `zombio_app`; startup explicitly
sets `runMigrations: false`. Deletion and audit-retention schedules use separate
login roles with only their required function execution.

All services have automatic deployment disabled. Provider state, PITR, EAS
builds, physical-device checks, distribution, and release approval are proved
through commit-bound records stored outside source control. The declaration is
not evidence that a provider resource exists or matches it.

## Data flow

1. The app presents the ZombIO disclosure and obtains affirmative consent.
2. The operating system presents foreground and, only when needed, background
   location permission.
3. During an active round, the app sends a timestamped precise-location sample
   over TLS to the authenticated location-ingress endpoint.
4. The API validates account, device, round membership, timestamp, sequence,
   accuracy, and plausible movement. Accepted coordinates go only to the
   transient Redis location store.
5. The proximity service compares current samples and produces an opaque,
   short-lived decision token. PostgreSQL receives the decision, participant
   identifiers, timestamps, source, and outcome. It receives no coordinates.
6. APNs and FCM receive a device token and a minimal event payload. The payload
   contains no coordinate, distance, movement history, attacker identity, or
   free-form player content.

The coordinate TTL ceiling is five minutes. The current foundation value is
two minutes and should remain shorter where the game still works. Expiry,
leaving a round, consent withdrawal, account deletion, and administrative
suspension all delete the participant's transient coordinate record.

## Trust boundaries

### Device

The device is untrusted for game decisions. It may submit stale, replayed, or
spoofed samples. It owns the local permission UI and must stop its background
task locally even when the API cannot be reached. Tokens belong in the OS
secure store. Debug builds must not print request bodies or permission-state
snapshots containing coordinates.

### Public API

The public API authenticates every sample and binds it to the session's
account, registered device, participant, and active round. It rate-limits by
account and device, rejects client-selected player IDs, and rejects stale,
out-of-order, inaccurate, or implausible samples. TLS terminates only at an
approved ingress. Request-body capture is disabled on location, session,
device-registration, abuse-report, and deletion routes.

### Transient location service

Redis is the only server-side coordinate store. It uses a separate logical
namespace and credentials from queues and resumable sessions. Keys contain
opaque player identifiers, never email addresses or display names. The
location service account may read and write those keys; game, admin,
notification, support, analytics, and backup jobs may not. Persistence,
replication outside the approved region, snapshots, keyspace notifications,
and slow-query body capture must be disabled or proved to omit values.

### Durable services

PostgreSQL stores accounts, consent records, devices, sessions, game state,
privacy-safe proximity evidence, reports, moderation actions, deletion
requests, and redacted audit events. Database constraints reject
coordinate-shaped keys in durable JSON. Admin responses expose identifiers
and moderation state needed for a case; they do not expose precise location or
movement history.

### Notifications

Notification workers receive a destination token and an allowlisted event.
User-visible title and body text stay generic on a locked screen. Provider
errors may record a documented error code and provider message ID, but never
the token, payload body, coordinate, email address, or display name.

### Operator access

Routine support has no Redis location access and no production database shell.
Production access is named, time-limited, ticketed, and audited. A break-glass
event needs an incident ID and a second reviewer. The audit record contains
the actor, action, subject identifier, outcome, and request ID; context is
allowlisted and redacted.

## Processor boundaries

ZombIO decides why the data is used. Hosting, managed database or Redis,
email, APNs, and FCM vendors may process only the data needed to provide their
service. Contracts must prohibit sale, advertising, behavioral analytics, and
independent reuse; require confidentiality, security controls, deletion or
return, incident notice, and approved subprocessors; and identify processing
regions.

APNs and FCM receive push tokens and minimal notification content. An email
provider receives an email address and account or deletion messages. The
infrastructure provider can host encrypted traffic and stored records. No
analytics, advertising, attribution, session-replay, or data-broker SDK is
approved for Milestone 1.

The labels “processor” and “service provider” are contract assumptions, not a
legal conclusion. Counsel must review each vendor's current terms and role
before production use.

## Consent and stop-tracking state machine

Tracking may enter `active` only when the account has accepted the current
privacy and location text, OS permission is sufficient, the device is
registered, and the participant is in an active round. Every other state is
closed to coordinate ingress.

The following events transition directly from `active` to `stopped`:

- the player taps Stop tracking or Leave round;
- the round ends or is canceled;
- the player signs out;
- the player withdraws location consent;
- foreground or background location permission is revoked;
- account deletion is requested;
- the account is suspended or disabled;
- the background task loses its round lease or is terminated by the OS; or
- the app detects an unrecoverable tracking error.

On transition, the device unregisters the location task and clears queued
samples before confirming the stop in UI. The server rejects later samples,
deletes current Redis coordinates, invalidates proximity tokens, and records a
redacted stop reason. If the network is unavailable, local collection still
stops immediately; server cleanup is retried without retaining coordinates in
the retry payload.

The integrated mobile controller performs local task and queue cleanup for its
wired stop reasons. The server uses account-wide cleanup for logout, consent
withdrawal, and deletion; player-wide cleanup for suspension and safety
blocks; and round-scoped cleanup for player and administrator forfeits and
terminal round mutations. Location ingress requires an active account, the
current terms and privacy versions, no later consent withdrawal, active round
membership, and no forfeit. It rechecks that authority after writing Redis so
a concurrent stop deletes the raced sample. Startup and Redis reconnect
reconciliation remove transient records that no longer pass the same authority
check.

Restarting requires a visible user action and a fresh check of consent,
permission, account, round, and device state. Reopening the app, receiving a
push, or restoring a process must not restart tracking by itself.

## Account deletion

Deletion is available in the app and on the web. A request immediately stops
tracking, revokes sessions and device push tokens, prevents new round joins,
and places the account in deletion-pending state. The deletion worker removes
or irreversibly de-identifies account-linked records within 30 days unless a
specific record must be retained for a documented legal, fraud, security, or
abuse purpose. Any exception is access-restricted, removed when the exception
ends, and never keeps coordinates.

## Distribution gates

Broader distribution is blocked until all of these are true:

- counsel has reviewed scope, age handling, privacy text, retention, deletion,
  incident response, processor terms, and applicable state law;
- a fresh Apple and Google policy review confirms the store drafts;
- `RETENTION.securityAuditMs` and the deletion job enforce 30 days;
- credentialed APNs and FCM delivery has been exercised without prohibited
  payload or log content;
- production operational logs have been checked against the repository's fixed
  allowlisted event schema;
- all processor names, regions, contracts, and subprocessors are recorded;
- privacy, deletion, and support URLs are public and tested;
- store answers match the shipped SDK and binary inventory; and
- the physical-device checklist has passing evidence for both platforms.
