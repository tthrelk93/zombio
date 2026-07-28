# Abuse response and operations

## Reporting path

An adult tester can report harassment, unsafe behavior, cheating, an
inappropriate name, or another concern from the player or round screen. The
form identifies the reported player and optional round, asks for a category,
and limits free text to the facts needed to investigate. It warns the reporter
not to include addresses, coordinates, phone numbers, medical details, or
other sensitive data.

The receipt shows a case ID and tells the reporter to contact local emergency
services for immediate danger. ZombIO is not an emergency service and must not
claim to monitor every report in real time.

## Triage and decision process

1. Authenticate the reporter, rate-limit submissions, and check duplicate or
   retaliatory patterns without discarding a credible safety report.
2. Restrict the case to the assigned moderator. Do not fetch Redis coordinates
   or ask the reporter for another player's location.
3. Preserve privacy-safe game events, account status, prior case count, and the
   report as it was submitted. Record every case view and action.
4. Pause a round or suspend a player when continued access creates a credible
   safety risk. Use the least action that addresses the risk.
5. Record the evidence considered, policy reason, action, reviewer, and expiry
   or follow-up date. Give the affected player an appeal path unless doing so
   would expose the reporter or create a safety risk.
6. Close or dismiss the case with a reason. Apply the retention schedule and
   release any hold when its reason ends.

Credible stalking, threats, coercion, doxxing, unsafe movement, suspected minor
participation, or coordinate exposure is a high-severity safety event. The
on-call operator pauses the affected round, disables relevant accounts, and
opens the incident process immediately. Counsel decides whether evidence,
notice, or law-enforcement handling is required.

## Moderator controls

- Moderators use named accounts with phishing-resistant multi-factor
  authentication. Shared accounts are prohibited.
- Permissions separate case review, player suspension, account deletion,
  production access, and audit review.
- The admin API never returns coordinates, routes, proximity distance, push
  tokens, password or session material, or another user's email address.
- Bulk export, arbitrary search, and direct database access are disabled for
  ordinary moderation.
- Every view and decision creates a redacted audit event retained for 30 days.
- Moderator access is reviewed monthly during the private test and removed on
  role change or inactivity.

## Operational controls

### Access and secrets

Production access is time-limited and linked to a ticket. Service identities
have separate credentials for API, location, game, notifications, moderation,
deletion, and audit expiry. Secrets live in the approved secret manager and
never in source, logs, tickets, or chat. Rotation is tested before the private
test and after any suspected exposure.

### Deployment and configuration

Two people review changes to permission declarations, retention, logging,
processor SDKs, ingress capture, Redis persistence, admin authorization, and
deletion. Deployment checks compare the expected binary permissions and SDK
inventory with the store disclosures. Feature flags cannot extend retention
or enable a new sink.

### Monitoring

Metrics cover accepted and rejected location-sample counts, Redis TTL health,
stop-to-delete outcomes, rejected post-stop samples, auth failures, report
backlog, privileged access, deletion completion, and audit-expiry completion.
Labels are low-cardinality and omit account, player, device, request-body,
token, coordinate, and report values.

The production API groups HTTP metrics into fixed route families and status
classes. It does not use raw paths, account IDs, device IDs, request IDs, email
addresses, or provider messages as metric labels. Framework request logging is
off. Operational failures use the fixed event names in the shared contract,
and the metrics endpoint requires its own bearer token.

The location and runtime Redis services have separate health checks and
credentials. An unknown key prefix or a command spanning both services is an
operational failure. Do not weaken that boundary to recover a timer or inspect
a player report.

### Incident response

1. Contain the affected account, credential, route, processor, or round.
2. Stop coordinate ingress if confidentiality is uncertain. Short gameplay
   downtime is preferable to continued sensitive collection.
3. Preserve redacted logs and configuration evidence. Do not copy Redis values
   into a ticket or incident document.
4. Rotate credentials and remove unapproved processor access.
5. Determine data classes, people, systems, time range, and deletion status.
6. Ask counsel to decide notification duties and timing.
7. Record corrective work, verify it on devices, and delete incident evidence
   when its approved retention ends.

### Backups and recovery

Redis coordinate data has no backup. PostgreSQL backups are encrypted, access
restricted, and tested. Restore procedures rerun completed account deletions
and retention jobs before restored data serves traffic. A recovery exercise
records counts and timings without copying personal data into the report.

## Processor review

Before a vendor receives production data, record its purpose, data classes,
region, retention, deletion method, incident terms, subprocessor list, and
contract owner. Remove the vendor or repeat the review when its SDK, purpose,
terms, region, or subprocessors change. Milestone 1 approves no advertising,
attribution, session replay, behavioral analytics, or data-sale processor.
