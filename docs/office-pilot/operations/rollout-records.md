# Rollout records

Rollout records bind an observed gate to one commit. They contain check names
and SHA-256 digests, never the raw evidence. Raw provider exports, EAS output,
device screenshots, rosters, and approvals stay in the approved evidence
store.

The eight record kinds are:

1. `prerequisite`
2. `authorization`
3. `render`
4. `eas`
5. `physical-device`
6. `dry-run`
7. `distribution`
8. `release`

Each normalized record has schema version 1, run and node IDs, the 40-character
commit, a canonical UTC observation time, the raw-evidence SHA-256, status
`passed`, and the exact check set defined in
`scripts/pilot-ops/rollout-records.mjs`. Extra fields are rejected so a token,
email, invite code, report body, or coordinate cannot be smuggled into the
normalized record.

## Read-only verification

Verify records without modifying the provider:

```sh
node scripts/pilot-ops/verify-rollout-records.mjs \
  --commit 615ffaeeebc945b7f908a134149f7f54c4632d62 \
  /secure/zombio-pilot/records/*.json
```

The command prints kind, status, commit, check count, and record digest. It does
not print the evidence digest or source content. A parse or validation failure
prints a fixed error.

Import one already-normalized observation into the external record directory:

```sh
node scripts/pilot-ops/import-rollout-record.mjs \
  --input /secure/zombio-pilot/staging/render-record.json \
  --output-directory /secure/zombio-pilot/records \
  --kind render \
  --commit 615ffaeeebc945b7f908a134149f7f54c4632d62
```

The importer uses create-once files with mode 0600 and refuses an output path
inside the repository. Re-running an import does not overwrite the first
record.

## External mutation adapter contract

`scripts/pilot-ops/mutation-adapter.mjs` is the common adapter for all eight
record kinds. A provider-specific caller supplies only `lookup` and `create`.
The common path:

1. derives a stable key from run ID, node ID, commit, and record kind;
2. writes a create-once intent containing only the desired digest;
3. looks up an existing resource by that key;
4. adopts an exact digest match;
5. rejects a conflicting match;
6. creates only when no match exists; and
7. writes a create-once outcome record.

The intent write happens before lookup or creation. A retry adopts the recorded
outcome. Provider adapters must pass the same key to Render, EAS, device-lab,
dry-run, distribution, and release systems. Do not call create when provider
lookup is unavailable; that is a blocked gate.

This repository deliberately has no live provider client. Adding one would
make a local validation command capable of deploying or distributing. The
authorized operator process owns provider credentials and calls the common
adapter from outside the source branch.

## Release check

The release record is last. It proves that all prior records refer to the same
commit, the distribution roster is current, two named reviewers approved, and
the release tag resolves to that commit. A stale record must be repeated rather
than edited.
