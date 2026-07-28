# Milestone 1 privacy and security boundary

## Status and scope

These documents define the privacy and security boundary for the Milestone 1
vertical slice. The approved use is an invitation-only, private test with
adults age 18 or older in the United States. Public, international, workplace,
school, family, or child-directed use is outside this boundary.

The repository controls and tests are engineering evidence. They do not
certify legal compliance. Broader distribution requires counsel and a fresh
review of the Apple App Store and Google Play policies immediately before
submission. Store forms, URLs, processor terms, and the shipped binaries must
be checked against the actual release.

The policy tests now inspect the integrated API, mobile location controller,
Redis location store, database migration, admin redactors, notification
policy, game authorization, and load tooling. That audit found open runtime
violations described below. The manual physical-device gate remains open, and
this revision does not claim completed testing on credentialed iOS or Android
devices.

## Documents

- [Architecture and security boundary](architecture-security-boundary.md)
- [Threat model](threat-model.md)
- [Data inventory and retention](data-inventory-retention.md)
- [Abuse response and operations](abuse-and-operations.md)
- [Draft privacy and deletion text](privacy-and-deletion-draft.md)
- [Draft Apple and Google disclosures](store-disclosures-draft.md)
- [Physical-device checklist](physical-device-checklist.md)

## Current release blockers

The shared `RETENTION.securityAuditMs` constant and the database purge function
both enforce 30 days. The real-service contract test exercises that function.
Production scheduling of that purge remains open, so those checks do not prove
that a deployed provider invokes it on time.

The foundation currently expires raw coordinates after two minutes. That is
inside this policy's five-minute ceiling. Two minutes remains the configured
value; five minutes is the maximum permitted value, not a reason to retain the
data longer.

The integrated server does not yet satisfy the stop-tracking contract. Its
location-access query checks round status and forfeit state, but not account
status or location-consent withdrawal. `RedisTransientLocationStore` can
delete a player's coordinates, but the API composition does not call that
operation for consent withdrawal, deletion, suspension, forfeit, or round end.
The policy suite keeps both gaps visible as failures.

The API timer and notification workers and both load CLIs still write raw
exception text to stderr. Those sinks need an allowlisted error serializer
before they meet the logging boundary.

The root Vitest `policy` project still collects only the validation canary, not
`tests/policy`. Until that workspace mapping is fixed, the declared policy
command does not execute this cross-cutting suite.

The web deletion URL, privacy-policy URL, support contact, processor list, and
store answers are drafts or placeholders. They must be real and reachable
before any store submission.
