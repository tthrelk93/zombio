# ZombIO Office Pilot Readiness — Revision 4 Recovery Plan

## Objective

Recover the accepted Office Pilot revision-3 source work from immutable base
`615ffaeeebc945b7f908a134149f7f54c4632d62`, correct the dependency-bootstrap
and pilot-operations contracts that made the paused revision-3 graph
unexecutable, replay central API commit
`97a99e5f27954fb256a8453b35dda0318bd8fab9`, and continue the untouched
private office-pilot rollout.

The graph must finish with the same approved Office Pilot result: a deployed
pilot environment, signed iOS and Android candidates, deliberate physical-device
and office dry-run evidence, an operator runbook, and an installable release
candidate. It does not authorize a public release, a merge to `main`, a Git
push, organization-wide expansion, or automatic cleanup.

## Locked scope and recovery authority

- Repository: `/Users/thomas.threlkeld/Developer/zombio`
- Plan ID: `zombio-office-pilot`
- Revision: `4`
- Proposed run: `zombio-office-pilot-r4`
- Immutable base: `615ffaeeebc945b7f908a134149f7f54c4632d62`
- Source recovery run: `zombio-office-pilot-r3`
- Preserved accepted revision-3 integration head:
  `72bd7d9f4a80df5fddac40587eecfa8bac03fac3`
- Preserved rejected central API source commit:
  `97a99e5f27954fb256a8453b35dda0318bd8fab9`
- Maximum worker concurrency: `4`

The raw `export-recovery-manifest` result from `zombio-office-pilot-r3` is the
authority for commit ranges, evidence archives, outcomes, blockers, and
untouched nodes. Revision 3 stays paused during planning. Starting revision 4
requires a later explicit run request that abandons revision 3 only as
“superseded by approved revision 4,” without cleanup or deletion.

The user approved the broader mechanical recovery needed to make the graph
executable. That approval permits deterministic dependency bootstrapping and a
shared rollout-verifier correction. It does not authorize external mutations
or approval of this immutable plan and graph.

## Why revision 4 is necessary

Revision 3 stopped at `central-api-integration`. The worker produced central
API commit `97a99e5f27954fb256a8453b35dda0318bd8fab9`, but its handoff claimed a
failed validation while the runner observed that validation pass. The rejected
handoff remains rejected; revision 4 reruns every central validation and
requires matching worker and runner evidence.

Planning review found four additional ancestor-contract defects that would
otherwise stop the untouched rollout:

1. `pnpm install --frozen-lockfile --prefer-offline` could fetch in the runner
   environment but not in a restricted worker. pnpm 11 also needs a writable
   store index, so a read-only user store alone is insufficient.
2. `verify-production-contract.mjs --mode local` was declared by the central
   consumer but unsupported by its provider.
3. Later nodes use rollout verifier argument shapes that the shared verifier
   CLI does not parse.
4. Mutation records and verifier records use incompatible schemas, while the
   verifier contract hard-codes `zombio-office-pilot-r2` provenance.

The recovery fixes these ancestors before their consumers launch. Validation
result mismatch detection remains unchanged and fail-closed.

## Dependency-bootstrap contract

`dependency-bootstrap-provider` is the only new root implementation node. It
owns a Node-only bootstrap entrypoint and focused `node:test` coverage. It must
not add dependencies or edit manifests and therefore can run from the immutable
base without an existing `node_modules` tree.

The entrypoint must:

- require Node `22.18.0` and pnpm `11.9.0`;
- materialize the exact foundation source commit
  `33cddee0370039549b87363f39947d90a4554914` into an isolated probe checkout;
- clone only the symlink-free pnpm `v11/files` content tree and regular
  `v11/index.db` from the readable source store into the run-owned writable
  store `/private/tmp/zombio-office-pilot-r4-pnpm-store-v11`; never copy the
  source store's `links` or `projects` metadata;
- bind that store to the foundation lockfile SHA-256 and the exact toolchain;
- reuse the store only when its metadata digest matches;
- populate an exact sibling staging directory carrying a bootstrap-owned marker,
  validate it, and atomically rename it into place so an interrupted copy never
  leaves an apparently valid target; it may prune only that exact marked,
  non-symlink staging directory on retry;
- reject symlinked source/target/staging path components, any symlink inside the
  source `files` seed, unexpected targets, a mismatched lockfile, a mismatched
  toolchain, an incomplete offline install, or network fallback;
- run the exact clean-checkout install
  `pnpm install --frozen-lockfile --offline --store-dir /private/tmp/zombio-office-pilot-r4-pnpm-store-v11`;
- emit only a redacted summary and digests; and
- leave the run-owned store outside every source branch for recovery. The graph
  must not clean it automatically.

`dependency-bootstrap-gate` repeats the exact preparation command and the
Node-only test before any recovered source node launches. Every later worker,
workerless gate, and final-validation batch repeats that idempotent preparation
before the same exact offline install. The store may therefore disappear while
the run is paused at a human gate and will be reconstructed without touching
the original checkout or coordinator-owned resources. The foundation owns the
locked workspace manifests and no descendant may add a dependency.

Forward proof during planning used a fresh clone at foundation commit
`33cddee0370039549b87363f39947d90a4554914`, an APFS clone of the readable pnpm
11 store, and the exact offline install command. It installed all 1,098 packages
with zero downloads. Directly using the read-only user store failed because
pnpm could not open its SQLite index; the run-owned writable clone is therefore
part of the contract rather than an optimization.

## Authoritative recovery inventory

The following accepted revision-3 worker commits are replayed with
`git cherry-pick`. Their archives are read-only provenance and must be
re-hashed before use.

| Recovery node | Preserved worker commit | Evidence archive SHA-256 |
|---|---|---|
| Pilot contract foundation | `33cddee0370039549b87363f39947d90a4554914` | `8b44e2f0ab0bcb338f064abadf5eac09f485a9ae4ec945cba416434b296d1c39` |
| Game, proximity, notifications | `6a47073bc794c29126676d514360a2e5f942b3b2` | `1438f768e17668cd48358ce8fd3e76f057d2bc2bc18a281374bbde5b110c6750` |
| Round and admin operations | `26376096fa91e27361514a8360768162b6026c01` | `bbac7b90a58de32e29f57eb5e8731a2ac7a2e1deb5e2a106229bbe9013281eef` |
| Deletion and privacy | `547babc2a130cfffa31ee8497b813f165c9db503` | `ac00305af56c03f3271124ca83f41cf18edd612b9f718e9e174985bf008a7241` |
| Deployment and observability | `4930cceef03aabc9c9df5d6dbfdae23b5f854810` | `5692e10d1af1dc96b3815fd97a1a5c785cc451c94d49b22a2bef33a3b9f3a044` |
| Pilot operations provider | `1b5fee1a891d8634fa405ae7a1d02c1c9415ccb8` | `0e8eeaee17179aff363aa139ed2e7e80f471dc0d2c1e245dfd3b7c12e6a3263e` |
| Mobile contract-mode correction | `23dfc9180b7b7e841d892020951011cd30b91fcf` | `67c3bd963c9d87712aa43a1e64067eb6f25d54757d1f36ea5f4bb71cd69e4b5f` |
| Mobile pilot client | `532e9872d98e5145a9b753a1d5af5d34319deddd` | `b62be2d0e06f704d6cb4235b8efe1349101ef928549cb6ec410b682e1260c06d` |

The central API commit
`97a99e5f27954fb256a8453b35dda0318bd8fab9` is preserved source work only. Its
revision-3 handoff supplied no accepted archive and is never cited as accepted
evidence.

## Recovery graph

### Serial bootstrap and foundation

1. `dependency-bootstrap-provider`
2. `dependency-bootstrap-gate` (workerless)
3. `pilot-contract-foundation-recovery`
4. `foundation-recovery-contract-gate` (workerless)

The foundation replay owns workspace manifests, `pnpm-lock.yaml`, shared
contracts, database schemas and migrations, validation entrypoints, and all
shared contract canaries. It replays only `33cddee...`. The gate executes the
same offline install and the exact compile/runtime probes consumed downstream.
Every Vitest command includes `--passWithNoTests=false`.

### Parallel recovered services

After the foundation gate, four disjoint workers may run concurrently:

- `game-proximity-runtime-recovery` replays `6a47073...`.
- `round-admin-operations-recovery` replays `26376096...`.
- `deletion-privacy-runtime-recovery` replays `547babc...`.
- `deployment-observability-recovery` replays `4930ccee...`.

`recovered-service-contract-gate` reruns the exact game, proximity,
notification, round/admin, deletion, policy, and deployment probes before any
consumer proceeds.

### Pilot-operations corrections

`pilot-ops-contract-provider` replays accepted commit `1b5fee1a...` and its
entrypoint gate repeats the inherited contract canaries.

`mobile-contract-mode-provider-correction` then replays accepted commit
`23dfc918...`. Its workerless gate proves both `--check-contract` and exact
`--mode contract` behavior before the mobile source replay.

`rollout-verifier-provider-correction` follows that accepted correction and is
the exclusive owner of:

- `scripts/pilot-ops/verifier-cli.mjs`
- `scripts/pilot-ops/verifier-contract.mjs`
- `scripts/pilot-ops/rollout-records.mjs`
- `scripts/pilot-ops/mutation-adapter.mjs`
- `docs/office-pilot/releases/templates/README.md`
- `tests/office-pilot/deployment/runtime/pilot-ops-verifiers.test.ts`
- `tests/office-pilot/deployment/runtime/rollout-records.test.ts`
- a focused exact-argv rollout compatibility test

It must implement one backward-compatible rollout record contract that:

- preserves schema-version-1 reading and the accepted `--check-contract`,
  `--mode contract`, `--commit <sha> --record <path>`, and adapter behaviors;
- adds schema version 2 records that mutation and verification code both
  consume;
- requires explicit current-run binding for new records and accepts
  `zombio-office-pilot-r4` rather than hard-coding revision 2;
- binds the recorded pilot source commit to an existing ancestor commit while
  preserving exact-commit mode for callers that supply `--commit`;
- supports authorization scope, provider identity, redacted evidence digest,
  canonical timestamp, passed status, and the exact required checks;
- supports the exact revision-4 downstream flag forms
  `--run zombio-office-pilot-r4 --record <path>` and, for authorization,
  `--run zombio-office-pilot-r4 --scope <scope> --record <path>`;
- keeps the older positional record forms readable for revisions 1–3;
- lets one Render deployment record satisfy both the deployment verifier and
  read-only deployed-environment probe through verifier-specific required-check
  subsets;
- rejects raw evidence, credentials, email addresses, coordinates, tokens,
  missing checks, wrong providers, wrong run IDs, non-ancestor source commits,
  malformed records, and conflicting idempotency intents; and
- never performs a provider mutation in contract or record-verification mode.

It must replace the inherited revision-2 template instructions with the exact
schema-version-2, revision-4 run-bound commands used by the graph. Later record
nodes may not infer a record shape from stale examples.

The focused canary must execute every exact downstream argv shape against
temporary valid and invalid records, including all three authorization scopes,
and prove that the same schema-version-2 record accepted by a verifier is
accepted by `executeRolloutRecordMutation`. It must also exercise the preserved
`--commit <sha> --record <path>` form. `rollout-verifier-contract-gate` repeats
that nonzero test command before any external-record consumer can launch.
The provider and gate also rerun the existing verifier and mutation-record
tests after updating them for schema-version-2 compatibility; the correction
cannot leave inherited provider tests failing for central validation.

`production-local-mode-provider-correction` is ordered after the shared
verifier correction and exclusively owns
`scripts/pilot-ops/verify-production-contract.mjs`, a provider-owned local
preflight module, and a focused test. It adds exact, read-only
`node scripts/pilot-ops/verify-production-contract.mjs --mode local` support
while preserving contract and record modes. Local mode validates the production
contract, isolated Render names, migration/runtime privilege split, pinned
origins and resource boundaries, and does not use credentials, network access,
provider mutation, or fabricated deployment evidence.

`production-local-mode-gate` runs the exact `--mode local` consumer command
before central recovery.

### Mobile and central recovery

`mobile-pilot-client-recovery` replays accepted commit `532e9872...` after the
mobile contract-mode gate. It cannot edit provider-owned pilot-operation
scripts. `mobile-release-config-gate` proves the exact mobile configuration
contract.

`central-api-recovery` waits for all service gates, the mobile configuration
gate, the rollout-verifier gate, and the production-local gate. It cherry-picks
preserved central API commit `97a99e5...`, without rewriting or relying on its
rejected handoff. It reruns the complete revision-3 central validation list with
the shared offline store, including exact filtered tests, local integration,
browser, load smoke, mobile contract mode, and production local mode. The
runner independently repeats the same declared argv. Any worker/runner result
mismatch fails closed.

`integrated-code-gate` repeats the integrated API test filter, production local
mode, rollout verifier canary, validation contract, and office-pilot integration
before the first human/external node.

### Untouched rollout continuation

The 29 revision-3 nodes downstream of central integration remain ordered and
retain their approved objectives and side-effect boundaries. Their dependency
install argv changes only to the sealed offline bootstrap contract, and their
record-verification argv changes only to the gated revision-4 run-bound form.

The sequence remains:

1. External prerequisite record and gate.
2. Render deployment authorization and gate.
3. Paid Render deployment and deployed-environment gate.
4. EAS internal-build authorization and gate.
5. Signed internal builds and gate.
6. Operator runbook candidate and gate.
7. Physical-device evidence and gate.
8. Office dry-run evidence and gate.
9. Coworker distribution authorization and gate.
10. Store-distribution builds and gate.
11. TestFlight/Google Play test-channel submission and gate.
12. Distribution acceptance record and gate.
13. Distribution install-smoke evidence and gate.
14. Office-pilot release candidate.
15. Final validation.

## Human and external gates

Graph approval authorizes no external mutation. The coordinator must pause
before preparing each applicable node and obtain the listed evidence or exact
authorization. A missing prerequisite pauses the run without abandoning it or
invalidating completed work.

| Gate | Required user/external input | Authorized action after confirmation |
|---|---|---|
| External prerequisites | Workplace approval, capped adult roster, private source reference, Render/Expo/Apple/Google accounts, operators, credentials, and devices | Record only redacted references and hashes |
| Render authorization | Named operator, second reviewer, exact source commit, paid-service consent, Oregon resource plan | Create/adopt only isolated pilot resources with auto-deploy off |
| EAS internal-build authorization | Apple/Google credentials, APNs/FCM, EAS project, iOS UDIDs, named operator and reviewer | Create/adopt internal ad-hoc/APK builds; no submission |
| Physical-device evidence | Human results from real iOS and Android devices | Record supplied evidence only; workers cannot claim device success |
| Office dry run | Deliberate small rehearsal and operator observations | Record redacted rehearsal evidence |
| Distribution authorization | Explicit approval for TestFlight external testing and Google Play internal testing for at most 25 approved adults | Build/submit only private test-channel artifacts |
| Distribution acceptance | Apple/Google processing and reviewer confirmation | Record acceptance state only |
| Install smoke | Human installation and API-origin confirmation on both platforms | Record supplied device evidence |
| Release candidate | Two-person approval tied to the exact pilot source and distribution artifacts | Record the private office-pilot candidate; no public release |

If mixed-campus GPS evidence fails, the run must pause for the material choice
between outdoor-only pilot scope and a separate proximity revision. It must not
weaken proximity acceptance automatically.

## Contract and gate matrix

| Provider | Gate | Consumers | Required proof |
|---|---|---|---|
| Dependency bootstrap provider | Dependency bootstrap gate | Foundation replay and every later worker/gate batch | Digest-bound clean checkout, exact Node/pnpm versions, reconstructible writable store, exact offline install |
| Foundation replay | Foundation contract gate | Four service workers, pilot operations, mobile, central | Exact compile/runtime canaries, nonzero test discovery, migration and validation entrypoints |
| Four service providers | Recovered service gate | Mobile, pilot operations, central | Game/proximity/push, admin/invite/passkey, deletion/privacy, policy, and deployment runtime probes |
| Pilot operations replay | Pilot operations entrypoint gate | Both corrections and later rollout nodes | All inherited verifier `--check-contract` entrypoints and nonzero verifier tests |
| Mobile-mode correction | Mobile contract-mode gate | Mobile replay and shared verifier correction | Exact `--check-contract` and `--mode contract` commands |
| Rollout-verifier correction | Rollout-verifier gate | Central and every external record/mutation node | Nonzero argv compatibility canary, schema interoperability, current-run binding, legacy behavior |
| Production-local correction | Production local gate | Central recovery | Exact `--mode local` read-only preflight |
| Mobile replay | Mobile release gate | Central | Exact mobile release configuration and contract tests |
| Central recovery | Integrated code gate | External prerequisite record | Integrated test discovery, production local mode, rollout verifier canary, full local integration |
| Each later record/mutation node | Its immediate workerless gate | Its direct successor | Run-bound record verifier or read-only provider probe |

Every schema-version-2 `gate_contracts` entry in `graph.json` names the provider,
gate, consumers, exact probe command, proof type, and direct provider-to-gate
dependency path. A consumer cannot launch until the runner records the
applicable gate receipt.

## Ownership and conflict boundaries

- Dependency bootstrap owns only `scripts/agent-graph/bootstrap-dependency-store.mjs`
  and `tests/agent-graph/dependency-bootstrap.test.mjs`; these paths do not
  overlap the later deployment provider's `scripts/pilot-ops` tree.
- Foundation exclusively owns manifests, lockfile, shared schemas, migrations,
  validation contracts, and foundation canaries.
- Recovered service nodes retain their disjoint revision-3 ownership.
- Mobile-mode correction runs before and is inherited by the shared verifier
  correction; they never edit the same path concurrently.
- Shared verifier correction owns common record/parser/mutation modules and its
  focused tests.
- Production-local correction owns the production wrapper/local module and its
  separate focused test.
- Mobile owns only mobile client/configuration paths.
- Central API recovery exclusively owns API composition and integrated/E2E
  scenarios.
- Later rollout nodes own only their approved runbook or redacted JSON record
  paths.
- No descendant may edit manifests, `pnpm-lock.yaml`, shared contracts,
  migrations, or another provider's verifier entrypoint.

## Validation closure

- Every non-bootstrap validation batch begins with the exact idempotent store
  preparation followed immediately by the exact sealed offline install. The
  Node-only bootstrap provider exists to make those commands possible.
- Every Vitest probe uses the exact project/configuration, filter path, working
  directory, and `--passWithNoTests=false` consumed downstream.
- Every recovered commit is validated in its worker and again by the runner.
- Every accepted revision-3 evidence archive is re-hashed and used as provenance
  only; it does not replace revision-4 validation.
- The rejected central handoff is never rewritten or accepted.
- Generated logs, package stores, provider artifacts, binaries, screenshots,
  rosters, credentials, and raw evidence stay outside source branches. Source
  records contain only redacted references and hashes.
- Recovery manifests are exported read-only after bootstrap/foundation, after
  central integration, and before each external pause.

Final validation repeats the offline install, verifier contract and rollout
compatibility tests, static checks, mobile and Docker configuration, integrated
API/browser tests, policy tests, office-pilot integration, load smoke and
benchmark, production local mode, every run-bound rollout record, and the final
release-candidate record.

## Proposed resources

- Run: `zombio-office-pilot-r4`
- Integration branch: `codex/agent-graph/zombio-office-pilot-r4/integration`
- Integration worktree:
  `/Users/thomas.threlkeld/Developer/zombio/.agent-graph-worktrees/zombio-office-pilot-r4/integration`
- Worker branches:
  `codex/agent-graph/zombio-office-pilot-r4/node/<node-id>/attempt-1`
- Worker worktrees:
  `/Users/thomas.threlkeld/Developer/zombio/.agent-graph-worktrees/zombio-office-pilot-r4/<node-id>-1`
- Run state and evidence:
  `/Users/thomas.threlkeld/Developer/zombio/.agent-graph/runs/zombio-office-pilot-r4/`
- Reconstructible run-owned dependency store:
  `/private/tmp/zombio-office-pilot-r4-pnpm-store-v11`

All resources remain after completion or pause. Cleanup requires a separate
explicit request.

## Completion criteria

Revision 4 completes only when:

- every accepted revision-3 commit has been replayed and freshly validated;
- the dependency bootstrap, rollout-verifier, mobile-mode, and production-local
  gates have passed;
- central commit `97a99e5...` has been replayed and accepted with matching worker
  and runner validation evidence;
- every human/external gate has deliberate, redacted, digest-bound evidence;
- the paid pilot environment is deployed from the exact approved source;
- signed iOS and Android test-channel builds are accepted and install-smoked;
- physical-device and office dry-run evidence is complete;
- the operator runbook is current; and
- final validation passes without a public release, Git push, `main` merge,
  scope expansion, or automatic cleanup.
