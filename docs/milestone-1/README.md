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

## Documents

- [Architecture and security boundary](architecture-security-boundary.md)
- [Threat model](threat-model.md)
- [Data inventory and retention](data-inventory-retention.md)
- [Abuse response and operations](abuse-and-operations.md)
- [Draft privacy and deletion text](privacy-and-deletion-draft.md)
- [Draft Apple and Google disclosures](store-disclosures-draft.md)
- [Physical-device checklist](physical-device-checklist.md)

## Current release blockers

The shared foundation constant `RETENTION.securityAuditMs` is 400 days. This
policy limits redacted security-audit records to 30 days. The shared contract
is outside this node's write ownership, so broader distribution stays blocked
until its owner changes the constant and the deletion job is tested.

The foundation currently expires raw coordinates after two minutes. That is
inside this policy's five-minute ceiling. Two minutes remains the configured
value; five minutes is the maximum permitted value, not a reason to retain the
data longer.

The web deletion URL, privacy-policy URL, support contact, processor list, and
store answers are drafts or placeholders. They must be real and reachable
before any store submission.
