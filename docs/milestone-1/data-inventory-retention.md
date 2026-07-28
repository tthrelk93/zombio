# Data inventory and retention

## Policy constants

These are release requirements for Milestone 1:

```text
coordinate_ttl_ceiling_ms = 300000
redacted_security_audit_retention_ms = 2592000000
```

Raw coordinate values expire no later than five minutes after receipt. The
current shared constant is two minutes, which is inside that ceiling. Shorter
retention wins.

Redacted security-audit events expire 30 days after `occurredAt`. The shared
`RETENTION.securityAuditMs` value and `purge_expired_security_audits` function
match that policy, and the real-service contract test exercises the function.
The API maintenance scheduler invokes the `security-audits` command every 24
hours. The command calls `purge_expired_security_audits`, whose database
predicate hard-deletes records older than exactly 30 days.

## Inventory

<!-- markdownlint-disable MD013 -->

| Data                                                                | Purpose and link                                                          | Store and access                                                  | Retention and deletion                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Email address                                                       | Sign-in, account and deletion messages; linked to account                 | PostgreSQL; auth and restricted support                           | Until account deletion, then delete unless a documented exception applies                             |
| Password hash                                                       | Authentication; linked to account                                         | PostgreSQL; auth service only                                     | Until account deletion                                                                                |
| Display name and player ID                                          | Gameplay and moderation; linked to account                                | PostgreSQL; game and restricted moderation                        | Delete or de-identify on account deletion, subject to a documented abuse hold                         |
| Consent version and time                                            | Prove which disclosure was accepted; linked to account                    | PostgreSQL; privacy operations                                    | Account life plus 30 days after deletion completion                                                   |
| Device ID and push token                                            | Session binding and gameplay notifications; linked to account             | PostgreSQL; token encrypted, hash for lookup; notification worker | Revoke immediately on sign-out, deletion, or invalid-provider response; remove on account deletion    |
| Session token hashes                                                | Authentication; linked to account                                         | PostgreSQL; auth service                                          | Revoke on sign-out, suspension, or deletion; maximum 30 days                                          |
| Precise coordinate, timestamp, accuracy, speed, and background flag | Current proximity decision; linked to participant while present           | Device, TLS request, transient Redis; location service only       | Delete on stop event and expire within five minutes; configured for two minutes; never durable        |
| Proximity decision and opaque token hash                            | Authoritative gameplay and anti-replay; linked to round participants      | PostgreSQL and short-lived Redis token                            | Token expires in two minutes; decision follows round-event retention and has no coordinate            |
| Round membership, infection, and game events                        | Operate and review the round; linked to player                            | PostgreSQL; game and restricted admin                             | Maximum 400 days in the current contract, then delete or de-identify                                  |
| Push delivery status                                                | Retry and diagnose delivery; linked to device                             | PostgreSQL; notification operations                               | Maximum 30 days; no token or payload body in delivery records                                         |
| Abuse report text and category                                      | Investigate safety and conduct; linked to reporter and subject            | PostgreSQL; assigned moderators only                              | Maximum two years unless counsel sets a shorter period; delete earlier when no longer needed          |
| Moderation action                                                   | Enforce and review conduct decisions; linked to case and actors           | PostgreSQL; moderators and security reviewers                     | Follow the abuse case; record a reason and any hold expiry                                            |
| Redacted security audit                                             | Investigate access and security decisions; indirect account or admin link | PostgreSQL; security reviewers                                    | Exactly 30 days, then hard-delete; never contains coordinates, tokens, email, headers, or report text |
| Operational log and metric                                          | Availability, rate, expiry, and error diagnosis                           | Approved logging service; service and environment labels          | Maximum 30 days; use counts and opaque request IDs, with no sensitive body or identifier              |
| Account deletion request                                            | Execute and prove deletion; linked to account until completion            | PostgreSQL; privacy operations                                    | Remove or de-identify 30 days after completion unless counsel requires limited proof                  |

<!-- markdownlint-enable MD013 -->

## Prohibited sinks

Coordinate-shaped data includes latitude, longitude, coordinate pairs,
geohashes, routes, raw location samples, precise-location strings, or a value
that can reconstruct them. It is prohibited in:

- PostgreSQL columns, JSON, events, audit context, idempotency responses, and
  notification outbox records;
- logs, traces, metrics labels, crash reports, error messages, support tickets,
  screenshots, fixtures, analytics, exports, and backups;
- admin, report, deletion, and player-facing responses;
- APNs or FCM payloads, notification titles and bodies, provider-error records;
- object storage, data warehouses, spreadsheets, chat, email, and issue
  trackers.

The allowed path is narrow: device memory and queue, encrypted ingress, and
transient Redis for the TTL. Durable proximity evidence records only the
participants, round, outcome, source, timestamps, and an opaque token hash.

## Redaction rules

Logging must be allowlist-based. Approved fields are service, environment,
event name, coarse outcome, numeric duration, opaque request ID, and documented
low-cardinality error code. The serializer must replace coordinate, password,
authorization, cookie, session, refresh, access, push-token, email, and report
text fields before the record reaches any sink.

Push payloads use the versioned contract allowlist. Unknown properties and
coordinate-shaped facts are rejected before serialization. Lock-screen copy
does not name the nearby player or reveal distance, place, infection source,
or report state.

The integrated API worker and both load entrypoints route operational failures
through the shared fixed-schema serializer. Its type does not accept exception
text or caller-defined fields. The policy audit exercises the API and load
sinks with hostile error content and checks that only the documented event,
operation, outcome, component, schema version, and retryable flag are emitted.

## Deletion and holds

The deletion worker uses the internal account ID to enumerate auth, device,
game, report, audit, and processor records. It records aggregate counts and
outcomes, not deleted values. It removes credentials, sessions, devices,
eligibility decisions, unused verification tokens, and idempotency records,
then de-identifies the account and player. A legal, fraud, security, or abuse
hold needs a case ID, owner, reason, record classes, access list, review date,
and expiry. Holds never retain raw coordinates and cannot be created for
product analytics.

Backups must exclude Redis coordinates. Durable backups inherit the source
record's deletion schedule through expiry or deletion-on-restore procedures.
Restore replay reapplies every completed deletion before traffic is enabled
and then reruns every retention command, including the exact 30-day security
audit purge. Tests must prove that an already completed deletion is not
silently reintroduced.
