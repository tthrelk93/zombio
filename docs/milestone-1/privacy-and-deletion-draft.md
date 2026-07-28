# Privacy and account deletion notice

Effective July 28, 2026. Notice version `privacy-2026-07`.

This notice covers the invitation-only ZombIO office pilot for adults age 18
or older in the United States. It does not describe a public, international,
school, family, or child-directed service. Repository controls are engineering
evidence and do not certify legal compliance. Counsel and a fresh Apple and
Google policy review remain required before broader distribution.

## Data and purposes

ZombIO uses an email address, password hash, display name, adult-eligibility
decision, current terms and privacy acceptance, device registration, session
records, game events, and privacy-safe operational records to provide and
secure the pilot. A safety report includes the category and text the reporter
chooses to submit. We use those records for authentication, gameplay, support,
abuse response, fraud prevention, and account deletion.

Location consent is a separate, optional choice. Declining it during account
creation preserves login, privacy controls, support, safety reports, and
account deletion. A player must affirmatively accept the current location
notice and grant the necessary operating-system permission before joining a
location-based round or sending a location sample.

During an active round, the app may send precise coordinates, capture time,
accuracy, speed, and background status over encrypted transport. Coordinates
exist only in the device's active task, the encrypted request, and transient
Redis storage. The configured Redis expiry is two minutes. Tracking stop,
round exit, sign-out, location-consent withdrawal, suspension, and account
deletion remove them sooner. Coordinates are prohibited from PostgreSQL,
notifications, analytics, logs, support tools, and backups.

## Sharing and processors

ZombIO uses hosting, managed PostgreSQL and Redis, Resend email, Apple Push
Notification service, and Firebase Cloud Messaging only to operate the pilot.
Those providers receive the minimum data needed for their service. ZombIO does
not sell personal data and approves no advertising, attribution, session
replay, behavioral analytics, or data-broker SDK.

The current processor list and purpose statements are published at
`https://www.zombio.app/processors`. Processor and service-provider labels are
contract assumptions, not a legal conclusion. Counsel must review each
provider's current terms and role before production use.

## Retention

Transient coordinates expire after two minutes and never become durable game
records. Session and notification-delivery records have a maximum 30-day
period. Redacted security audits are hard-deleted after exactly 30 days by the
recurring `security-audits` maintenance job. Game events have a maximum
400-day period. Safety reports have a maximum two-year period unless counsel
sets a shorter period or a documented hold applies. Completed deletion
receipts and consent proof are removed 30 days after completion.

## Choices

Players may stop tracking, leave a round, withdraw location consent, revoke
operating-system permission, sign out, report or block another player, or
delete an account. Withdrawing location consent immediately closes round join
and coordinate ingress, clears transient coordinates, and preserves account
login, privacy controls, support, safety reports, and deletion. Withdrawing
the current terms or privacy acceptance revokes sessions because those
acceptances remain required for account and gameplay access.

## Account deletion

Deletion is available in the app and at
`https://www.zombio.app/deletion`. The public page gives the same response for
every email address. For an eligible matching account, Resend sends a
single-use verification link that expires after 30 minutes. The plaintext
token stays in the browser fragment and is submitted in the confirmation body;
the database stores only its SHA-256 hash.

An accepted request synchronously marks the account deletion-pending, revokes
sessions and devices, blocks round admission and location ingress, and deletes
transient Redis coordinates. The idempotent deletion worker then removes
credentials, devices, sessions, eligibility records, unused verification
tokens, and idempotency records; de-identifies the account and player; and
locks the completion counts to the deletion request. Safety and game records
that remain during their stated retention are linked only to the de-identified
player. A documented legal, fraud, security, or abuse hold must identify its
owner, scope, reason, and expiry and can never retain raw coordinates.

Restore procedures replay every completed deletion before restored services
receive traffic, then rerun all retention commands. This prevents a backup
from restoring credentials or identity material for a deleted account.

## Security and contact

ZombIO uses access control, encrypted transport, separate transient-coordinate
storage, fixed-schema operational events, and recurring deletion and retention
jobs. No system can promise absolute security.

Privacy and security questions: `privacy@zombio.app`.

Account and deletion support: `support@zombio.app`.

Safety reports and conduct appeals: `safety@zombio.app`.
