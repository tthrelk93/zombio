# Pilot verifier records

The 15 scripts in `scripts/pilot-ops` accept the same read-only interface:

```sh
node scripts/pilot-ops/verify-render-deployment.mjs \
  --commit <40-character-commit> \
  --record /secure/zombio-office-pilot-r2/render.json
```

Use `--check-contract` by itself to inspect an entrypoint's provider and exact
check set. Contract mode reads no record, credential, provider state, or device
evidence.

Behavior-mode records contain only normalized gate metadata:

```json
{
  "schemaVersion": 1,
  "verifier": "verify-render-deployment",
  "runId": "zombio-office-pilot-r2",
  "nodeId": "render-deployment",
  "commitSha": "615ffaeeebc945b7f908a134149f7f54c4632d62",
  "provider": "render",
  "observedAt": "2026-07-28T12:00:00.000Z",
  "evidenceSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "status": "passed",
  "checks": [{ "name": "api-no-migration-privilege", "result": "passed" }]
}
```

The example check list is intentionally incomplete. Get the exact ordered list
from that script's contract mode. Raw exports, credentials, emails, roster
members, screenshots, device identifiers, report bodies, invite codes, and
coordinates stay in the approved external evidence store. The source record
contains only its SHA-256 digest.

`probe-deployed-environment.mjs` can additionally load an already authorized
read-only adapter with `--adapter <absolute-module-path>`. The adapter exports a
`probe` function and returns only `commitSha`, `provider`, `status`, and the
requested check-name array. The verifier rejects extra probe fields.
