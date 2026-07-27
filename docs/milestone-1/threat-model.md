# Milestone 1 threat model

## Scope

This model covers the mobile app, public API, transient coordinate store,
durable database, notification path, admin surface, and operator access for a
private US adult test. It assumes TLS works, managed services honor their
contracts, and account owners control their email inboxes. Those assumptions
must be rechecked before broader distribution.

The assets with the highest harm potential are precise coordinates, location
permission state, account credentials, push tokens, abuse-report text, and the
ability to correlate two players in time and place.

## Adversaries and misuse

- A player may stalk another participant, scrape nearby events, spoof a route,
  replay a sample or token, automate infections, or make false reports.
- A stranger may steal a session, enumerate accounts, or use notifications on
  a locked screen to infer participation.
- An operator may browse data outside a ticket or export records to an
  unapproved system.
- A compromised service, dependency, processor, log sink, backup, or support
  tool may copy sensitive data.
- A participant may be under 18 despite the adult-only gate or may join while
  pressured by another person.

## Threats and controls

<!-- markdownlint-disable MD013 -->

| Threat                                        | Required controls                                                                                                                                | Residual risk and check                                                                                             |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Another player learns a precise location      | Never return coordinates, maps, bearings, or exact distance; use opaque expiring proximity tokens; generic notifications                         | Repeated binary nearby events can still reveal patterns. Rate-limit observations and test colluding accounts.       |
| Coordinate history becomes durable            | Redis-only values, five-minute maximum TTL, no persistence or backups, deletion on every stop event, provider validation after integration       | Redis or provider settings can drift. Inspect production configuration and expiry metrics.                          |
| Spoofed or replayed samples change game state | Bind samples to account, device, participant, and round; server time and sequence checks; accuracy and speed bounds; one-time proximity evidence | Consumer GPS cannot prove physical presence. Treat device GPS as a game signal, not a safety guarantee.             |
| Logs or traces copy secrets or location       | Disable body capture; allowlist audit fields; redact tokens, coordinates, email, report text, and headers before serialization                   | SDKs can capture data before application redaction. Inspect exported telemetry and crash reports on devices.        |
| Push messages reveal sensitive context        | Allowlisted payload schema, generic lock-screen copy, no player identity, coordinates, distance, or report content                               | A notification still reveals that the user plays ZombIO. Test hidden-preview settings on both platforms.            |
| Admin or support access is abused             | No coordinate view, least privilege, named time-limited access, ticket and second reviewer for break glass, 30-day redacted audit                | Privileged infrastructure staff may reach backing services. Review provider roles and access logs.                  |
| Consent is bypassed or silently restored      | ZombIO disclosure before OS prompt, current consent version, explicit start, closed-by-default state machine, no automatic restart               | OS upgrades and restore flows vary. Run the physical-device matrix after platform updates.                          |
| Tracking continues after a stop event         | Local task unregisters immediately; server rejects samples, deletes Redis values, and invalidates proximity tokens for every stop transition     | Offline cleanup can lag while the device is unreachable. Local collection must stop without waiting for the server. |
| Deletion leaves linked copies                 | Revoke first, enumerate systems by account ID, delete or de-identify within 30 days, verify processors, record redacted completion               | Legal or abuse holds may retain limited records. Document the reason, scope, owner, and expiry.                     |
| Abuse reports become a harassment channel     | Rate limits, reporter authentication, structured categories, restricted free text, evidence-preserving moderation, appeal and retaliation checks | Moderators can make mistakes and reports can be false. Require recorded reasons and periodic case review.           |
| A minor enters an adult private test          | Invitation gate, date-of-birth or adult attestation chosen with counsel, tester agreement, rapid removal path                                    | Self-attestation is weak. No public acquisition or child-directed marketing is allowed in this scope.               |
| A processor or SDK reuses data                | Approved vendor list, contract limits, subprocessor review, no ads or analytics SDKs, binary and network inspection                              | Vendor terms change. Review them again before submission and on material updates.                                   |
| Service compromise exposes many accounts      | Separate credentials and networks, encryption, rotation, rate limits, minimal retention, incident runbook                                        | Account email and gameplay records remain linkable. Test restore, rotation, and breach-notice inputs.               |

<!-- markdownlint-enable MD013 -->

## Abuse cases that stop a test

The operator pauses the affected round and preserves privacy-safe evidence when
there is a credible report of stalking, threats, coercion, unsafe movement,
doxxing, unauthorized minor participation, or a coordinate exposure. The game
must not ask players to chase, confront, enter private property, drive while
playing, or ignore emergency guidance.

## What would change this model

Public matchmaking, minors, international availability, advertising,
analytics, social graphs, direct messaging, Bluetooth ranging, maps, public
leaderboards, or retention of route history all need a new threat model and
privacy review before implementation.
