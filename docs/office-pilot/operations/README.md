# Office pilot operations

This directory is the operator entry point for the office pilot. The repository
contains a deployment declaration and read-only verification tools. Nothing in
this change creates a Render service, submits an EAS build, changes a
distribution roster, or releases an app.

The current production target is one Render API in Oregon, a paid Oregon
PostgreSQL database with point-in-time recovery, two private diskless Redis
services, and static admin and public clients. `render.yaml` disables automatic
deployment for every service. An operator must still confirm the provider state
before it counts as evidence.

Use these runbooks in order:

1. [Deploy and verify the service boundary](deployment.md).
2. [Collect and verify rollout records](rollout-records.md).
3. Run the unchanged [physical-device checklist](../../milestone-1/physical-device-checklist.md).
4. Review [incident and recovery procedures](incident-and-recovery.md) before distribution.

Generated logs, provider exports, screenshots, build files, rosters, approvals,
and rollout records stay outside the source checkout. The examples use
`/secure/zombio-pilot/records`; replace it with an access-controlled location
that has an approved retention period.

The release gate is still open if any record is missing, refers to a different
commit, has expired authorization, or contains an unchecked item. A successful
automated test run does not replace the physical-device or two-person approval
records.
