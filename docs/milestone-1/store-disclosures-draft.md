# Apple and Google pilot disclosures

## Use of these disclosures

These answers describe the July 28, 2026 office-pilot binary. Store submission
still requires comparison with the shipped permissions, SDKs, network traffic,
server behavior, processor terms, and public URLs. Counsel and a fresh
platform-policy review are required before broader distribution.

Official review sources checked for these disclosures:

- Apple [App Review Guidelines][apple-review] and
  [App Privacy Details][apple-privacy]
- Apple [background location purpose key][apple-location]
- Google [background location requirements][google-background]
- Google [prominent disclosure guidance][google-disclosure]
- Google [Data safety form guidance][google-data-safety]
- Google [account deletion requirements][google-deletion]

## Apple purpose strings

`NSLocationWhenInUseUsageDescription`:

> ZombIO uses your precise location during an active round to verify when
> participating players are close enough for game events. Other players never
> see your location.

`NSLocationAlwaysAndWhenInUseUsageDescription`:

> ZombIO uses your precise location during an active round, including while
> the app is in the background, to verify nearby-player events. Tracking stops
> when you stop tracking, leave the round, withdraw consent, or the round ends.

Review notes should state that location is the core multiplayer mechanic;
background access continues a user-started active round; coordinates expire
within five minutes and currently target two minutes; no player or moderator
sees them; and denial leaves privacy, safety, and deletion controls available.

The current `apps/mobile/app.config.ts` strings are shorter foundation text.
The mobile owner must replace them with the reviewed release text and verify
the generated `Info.plist`. This node does not own manifests or runtime code.

## Apple App Privacy disclosure

<!-- markdownlint-disable MD013 -->

| Data type          | Collected              | Linked              | Tracking | Purpose                                         |
| ------------------ | ---------------------- | ------------------- | -------- | ----------------------------------------------- |
| Email Address      | Yes                    | Yes                 | No       | Account management, authentication, support     |
| User ID            | Yes                    | Yes                 | No       | Account, gameplay, fraud prevention, moderation |
| Device ID          | Yes                    | Yes                 | No       | Session and push delivery                       |
| Precise Location   | Yes                    | Yes while transient | No       | Nearby-player gameplay and anti-cheat           |
| Gameplay Content   | Yes                    | Yes                 | No       | Run and review rounds                           |
| Other User Content | Yes, abuse-report text | Yes                 | No       | Safety, support, moderation                     |

<!-- markdownlint-enable MD013 -->

Select App Functionality for all listed data. Select Security or Fraud
Prevention where App Store Connect presents those purposes for identifiers and
gameplay records. Do not select advertising, developer marketing, product
personalization, or analytics. ZombIO does not track users and does not use the
AppTrackingTransparency permission.

Before submission:

- add public Privacy Policy and Privacy Choices or deletion URLs;
- confirm the in-app account deletion path works;
- inventory Apple frameworks and every third-party SDK;
- confirm no diagnostic, analytics, advertising, attribution, or session
  replay collection is present;
- test location denial, withdrawal, background use, and stop transitions; and
- give App Review a valid adult test account and steps to start and leave a
  round.

## Google prominent disclosure

Show this branded disclosure immediately before the Android location runtime
permission and require an affirmative **Continue** action:

> ZombIO collects precise location data to enable nearby-player alerts and
> infection events during an active round even when the app is closed or not
> in use. Coordinates are sent to ZombIO, deleted when tracking stops, and
> expire within five minutes. Other players do not see them. We do not sell or
> use this data for advertising or analytics. You can stop in the app or in
> Android settings.

Do not combine consent with terms acceptance, preselect it, or show the system
dialog first. **Not now** leaves account, privacy, report, and deletion controls
available but disables joining a location-based round.

## Google background-location permission declaration

- Core feature: a user explicitly joins an active, real-time location game.
  Nearby alerts and infection decisions must continue while the user switches
  apps or locks the screen during that round.
- Minimum scope: request foreground permission first. Request background
  permission only when the user starts a round and only if physical-device
  testing proves foreground service behavior is insufficient.
- Permissions to explain from the generated manifest:
  `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`,
  `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, and
  `FOREGROUND_SERVICE_LOCATION`.
- Store listing: describe background location as part of the core active-round
  feature. Do not imply passive tracking outside a joined round.
- Review access: provide a working adult test account, round setup, and any
  region or scheduling instructions.
- Video: show app launch, full prominent disclosure, Continue, system prompts,
  active background behavior, the visible tracking indicator, Stop tracking,
  the denied path, and the core nearby event. Show any scrolling.
- Privacy policy: publish it in the app and Play Console. It must match the
  disclosure, retention, processors, consent withdrawal, and deletion flow.
- Release audit: inspect every active bundle in internal, closed, open, and
  production tracks. Remove superseded bundles that still request an
  unapproved permission.

## Google Data safety disclosure

Declare data as collected when it leaves the device, even if the server keeps
it briefly.

<!-- markdownlint-disable MD013 -->

| Data category                      | Collected                | Shared | Purpose                                         |
| ---------------------------------- | ------------------------ | ------ | ----------------------------------------------- |
| Email address and user identifiers | Yes                      | No     | Account management, app functionality, security |
| Device identifiers                 | Yes                      | No     | Authentication, push delivery, security         |
| Precise location                   | Yes, during active round | No     | App functionality, fraud prevention             |
| App activity and gameplay          | Yes                      | No     | App functionality, fraud prevention             |
| Other user-generated content       | Yes, abuse reports       | No     | Support, safety, moderation                     |

<!-- markdownlint-enable MD013 -->

Draft form answers: data is encrypted in transit; users can request deletion
in the app and through the public web URL; no data is sold; no data is used for
advertising or behavioral analytics; and the app is for adults in this private
test. “Shared” must be re-evaluated against Google's current definitions and
each processor relationship rather than copied from this table.

Before submission, reconcile the form with the SDK data-safety disclosures,
generated manifest, network capture, processor list, retention jobs, privacy
policy, in-app disclosure, and public deletion page.

[apple-location]: https://developer.apple.com/documentation/bundleresources/information-property-list/nslocationalwaysandwheninuseusagedescription
[apple-privacy]: https://developer.apple.com/app-store/app-privacy-details/
[apple-review]: https://developer.apple.com/app-store/review/guidelines/
[google-background]: https://support.google.com/googleplay/android-developer/answer/9799150
[google-data-safety]: https://support.google.com/googleplay/android-developer/answer/10787469
[google-deletion]: https://support.google.com/googleplay/android-developer/answer/13327111
[google-disclosure]: https://support.google.com/googleplay/android-developer/answer/11150561
