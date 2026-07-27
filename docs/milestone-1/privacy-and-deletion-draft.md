# Draft privacy and deletion text

> Draft for a private US adult test. Replace every bracketed placeholder and
> obtain counsel review before use. Repository controls do not certify legal
> compliance.

## Short in-app location disclosure

ZombIO uses your precise location to decide whether participating players are
close enough for game events during an active round. If you turn on background
location, collection continues while the app is closed or not in use so the
round can keep working. Other players and moderators do not see your precise
location.

Coordinates are sent to ZombIO, kept in a transient store for no more than five
minutes, and never put in notifications, logs, analytics, or durable game
records. ZombIO does not sell location or other personal data and does not use
it for advertising or behavioral analytics.

You can choose Not now and use account and safety settings, but you cannot join
location-based rounds. During a round, use Stop tracking or Leave round to stop
collection. You can also withdraw consent in Privacy settings or revoke the
permission in your phone settings. Tracking does not restart until you take a
visible action and grant the required permission again.

Controls: **Not now** and **Continue**

## Privacy notice

### Scope

This notice covers the ZombIO invitation-only test in the United States. The
test is for adults age 18 or older. Do not participate if you are under 18.

### Data we collect

We collect your email address, password hash, display name, consent record,
device and session identifiers, push token, round and gameplay records, and
reports you send to us. During an active round, we collect precise coordinates,
capture time, accuracy, speed if supplied by the phone, and whether collection
happened in the background.

We also create privacy-safe records about authentication, proximity outcomes,
game events, notification delivery, moderation, account deletion, and security
decisions. These records do not contain coordinates.

### How we use data

We use the data to create and secure accounts, run rounds, verify nearby-player
events, send gameplay notifications, prevent cheating, respond to abuse and
safety reports, delete accounts, and diagnose service failures. We do not sell
personal data. We do not use personal data for advertising, marketing
profiles, cross-service tracking, or behavioral analytics.

### Sharing and processors

We give approved hosting, database, cache, email, Apple notification, and
Google notification providers only the data needed to perform their service.
They may not use it for advertising, analytics, or their own purposes under
our contracts. The final notice must name or link to the actual providers and
describe their processing regions: [PROCESSOR LIST URL].

We may disclose limited information when counsel determines that law requires
it or when needed to protect a person's safety, security, or rights. We do not
provide another player with your precise location.

### Retention

Coordinates are deleted when tracking stops and always expire within five
minutes; the current system target is two minutes. Push delivery and redacted
operational records are kept for no more than 30 days. Redacted security audit
events are kept for exactly 30 days. Game events may be kept for up to 400 days
and abuse reports for up to two years while the private test evaluates fraud,
safety, and appeals. We delete data sooner when it is no longer needed.

The shared security-audit setting is 30 days. Release remains blocked until the
integrated provider proves deletion and expiry at that value.

### Your choices

You may decline location permission, stop tracking, leave a round, withdraw
location consent, sign out, or delete your account. Declining or withdrawing
location prevents participation in a location-based round. It does not prevent
access to privacy, safety, and deletion controls.

### Account deletion

In the app, open **Settings > Account > Delete account**, review the effect,
type `DELETE`, and confirm. The request stops tracking, revokes sessions and
push tokens, and prevents new round participation immediately.

You may also use [PUBLIC DELETION URL] without reinstalling the app. We delete
or irreversibly de-identify account-linked data within 30 days after verifying
the request. We may retain a limited record when required for a documented
legal, fraud, security, or abuse reason. We restrict that record, delete it
when the reason ends, and never retain raw coordinates for an exception.

### Security and contact

We use access controls, encryption in transit, separation of transient
coordinates from durable records, redaction, and retention jobs. No system can
promise absolute security. Report a privacy or security issue to [PRIVACY AND
SECURITY CONTACT]. Questions and appeals may be sent to [SUPPORT CONTACT].

Effective date: [DATE]. Notice version: [VERSION].

## Public web deletion page

Page title: **Delete your ZombIO account**

Use this page to request deletion of your ZombIO account and associated data.
You do not need the app. Enter the email address used for the account. We will
send a single-use verification link; do not send us a password, location,
government ID, or report details.

After verification, show the account's display name and these effects:

- location tracking stops and transient coordinates are deleted;
- sessions and push tokens are revoked;
- the account can no longer join a round; and
- account-linked data is deleted or de-identified within 30 days, subject to
  the limited exceptions in the privacy notice.

Controls: **Cancel** and **Request deletion**

Confirmation: “Your deletion request was received on [DATE]. Tracking and
account access have stopped. We will email you when deletion is complete. Keep
case [CASE ID] for support.”

The production page must use HTTPS, resist account enumeration, rate-limit
requests, expire verification links, provide the privacy-policy URL, and work
without installing or opening the app.
