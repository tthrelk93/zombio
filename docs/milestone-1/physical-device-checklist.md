# Physical-device privacy checklist

Gate status: open. A named reviewer must complete every applicable item on
credentialed physical iOS and Android devices and attach redacted evidence.
Empty boxes mean untested. This checklist records the manual release gate; it
does not claim completed device testing or certify legal compliance.

## Test record

- Build commit:
- iOS device and OS:
- Android device and OS:
- Reviewer and date:
- API, Redis, database, log, and push environments:
- Evidence folder and issue links:

Use production-shaped development builds. Expo Go is not valid evidence for
background location or notification behavior. Use adult test accounts and a
private test round. Never paste coordinates, tokens, emails, or report text
into screenshots, issue trackers, or this record.

## Install and disclosure

- [ ] A fresh install shows the ZombIO disclosure before any OS location
      prompt.
- [ ] The disclosure names precise location, background collection, active
      round purpose, five-minute ceiling, processor transmission, no sale, no
      advertising or analytics, other-player boundary, and stop controls.
- [ ] Continue and Not now are equally visible. Not now does not create a
      consent record or request OS permission.
- [ ] Privacy notice, deletion, report, and support controls work without
      location permission.
- [ ] A stale disclosure version requires fresh consent before tracking.

## Permission sequences

- [ ] iOS Allow Once, While Using, Always, reduced accuracy, and denial each
      produce the documented state and never loop prompts.
- [ ] Android approximate, precise, foreground, background, Don't allow, and
      Don't ask again each produce the documented state.
- [ ] Background permission is requested only when starting an active round
      and after the prominent disclosure.
- [ ] Revoking foreground or background permission in system settings stops
      collection and closes coordinate ingress.
- [ ] Restoring permission does not restart tracking until the user explicitly
      starts or rejoins.

## Active and background behavior

- [ ] Starting a round shows an accurate tracking indicator and current stop
      control.
- [ ] Locking the screen, switching apps, process suspension, low-power mode,
      and OS background limits match the disclosed behavior.
- [ ] Force quit and reboot do not silently restart tracking.
- [ ] Loss of network does not create a durable coordinate queue. Local
      collection stops immediately when the user requests it.
- [ ] Stale, duplicate, inaccurate, impossible-speed, wrong-device, and
      wrong-round samples are rejected without leaking their values to logs.

## Stop-transition matrix

For every row, capture device task state, API rejection, Redis deletion or TTL,
proximity-token invalidation, redacted audit event, and UI state.

| Trigger                             | iOS | Android | Server evidence |
| ----------------------------------- | --- | ------- | --------------- |
| Stop tracking                       | [ ] | [ ]     | [ ]             |
| Leave round                         | [ ] | [ ]     | [ ]             |
| Round completed                     | [ ] | [ ]     | [ ]             |
| Round canceled                      | [ ] | [ ]     | [ ]             |
| Sign out                            | [ ] | [ ]     | [ ]             |
| Consent withdrawn                   | [ ] | [ ]     | [ ]             |
| Permission revoked                  | [ ] | [ ]     | [ ]             |
| Deletion requested                  | [ ] | [ ]     | [ ]             |
| Account suspended                   | [ ] | [ ]     | [ ]             |
| OS terminates task or lease expires | [ ] | [ ]     | [ ]             |
| Unrecoverable tracking error        | [ ] | [ ]     | [ ]             |

## Data sinks and retention

- [ ] Observe raw Redis values only through an approved, ephemeral test tool;
      prove deletion on stop and expiry within the configured two minutes.
- [ ] Verify the configured value cannot exceed the five-minute policy ceiling.
- [ ] Query PostgreSQL after gameplay and confirm no coordinate-shaped column
      or JSON value exists.
- [ ] Inspect API, proxy, platform, crash, and provider logs. Coordinates,
      auth values, push tokens, email, and report text are absent.
- [ ] Inspect APNs and FCM payloads and locked-screen copy. They reveal no
      coordinate, distance, player identity, report content, or free text.
- [ ] Verify redacted security audits expire after 30 days in an accelerated
      environment. The matching shared constant is not completion evidence.
- [ ] Verify coordinate Redis is excluded from snapshots and backups.

## Abuse and account deletion

- [ ] Submit each report category, verify rate limits and restricted moderator
      access, and confirm admin responses contain no prohibited fields.
- [ ] Suspend and reinstate a player with named reviewer, reason, appeal state,
      and redacted audit evidence.
- [ ] Request deletion in the app. Tracking stops, sessions and push tokens are
      revoked, and new samples and round joins are rejected immediately.
- [ ] Request deletion from the public HTTPS page without the app. The flow
      resists email enumeration and expires its verification link.
- [ ] Run the deletion worker across every inventory store and approved
      processor, then restore a backup and prove deletion is not reintroduced.

## Store evidence

- [ ] Generated iOS purpose strings match the reviewed submission text.
- [ ] The Android prominent-disclosure video shows accept, deny, background
      core functionality, and Stop tracking.
- [ ] Generated manifests, entitlements, SDK inventory, and network traffic
      match the App Privacy and Data safety drafts.
- [ ] Privacy, privacy-choices, deletion, and support URLs are public, stable,
      and reachable without authentication where required.
- [ ] Counsel and named owners approved the adult private US scope and a fresh
      Apple and Google policy review was completed for this build.

## Evidence handling

- [ ] Keep screenshots, device logs, provider exports, build files, tester
      rosters, and approvals outside the source checkout.
- [ ] Hash the redacted evidence bundle and create one normalized
      `physical-device` rollout record for the exact build commit.
- [ ] Run `scripts/pilot-ops/verify-rollout-records.mjs` against that record.
      Its output contains only the commit, check count, status, and record
      digest.
- [ ] Have a named second reviewer confirm that both platform checklists are
      complete. Do not replace an unchecked device step with automated
      evidence.
