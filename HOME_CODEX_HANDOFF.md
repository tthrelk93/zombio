# ZombIO home-computer development handoff

This branch transfers ZombIO development from the work computer to a new Codex
installation without discarding accepted work or pretending that a sealed run
can be resumed on a different filesystem.

## Start here

The checked-out branch must be `main` on GitHub or
`codex/zombio-home-transfer` locally, at a commit whose first parent is:

```text
26adb515fdd7f78106e29ac5366d2ca078bc6646
```

That commit is the accepted integration head of `zombio-office-pilot-r4`. It
contains the revision-6 product baseline plus the accepted revision-4
dependency-bootstrap provider.

Run this before planning or editing:

```bash
shasum -a 256 -c home-transfer/zombio-office-pilot-r4/SHA256SUMS
git cat-file -e 26adb515fdd7f78106e29ac5366d2ca078bc6646^{commit}
git cat-file -e 33cddee0370039549b87363f39947d90a4554914^{commit}
```

Stop if any check fails.

## Authoritative transferred artifacts

The directory `home-transfer/zombio-office-pilot-r4/` contains:

- `recovery-manifest.json`: raw, read-only runner export; authoritative for
  outcomes, untouched nodes, commits, blockers, evidence, and contracts.
- `plan.md` and `graph.json`: immutable approved revision-4 artifacts.
- `approval.json`: immutable revision-4 approval record.
- `evidence/dependency-bootstrap-provider/attempt-1.zip`: accepted evidence for
  the only completed implementation node in revision 4.
- `SHA256SUMS`: exact digests for every transferred artifact and this handoff.

Do not reconstruct the recovery inventory from this document. Use the raw
manifest.

## Exact predecessor state

- Run: `zombio-office-pilot-r4`
- Status at export: `paused`
- Original immutable base: `615ffaeeebc945b7f908a134149f7f54c4632d62`
- Accepted integration head: `26adb515fdd7f78106e29ac5366d2ca078bc6646`
- Approved plan SHA-256:
  `2b38c0d389974033866d6e06388f12db08be10a1ea6b6324b6ad2cc0a52e7253`
- Approved graph SHA-256:
  `d53d6f356572aebc02d5e073e054b02868156be667fb554f1960722c934dbf2b`
- Approval-record SHA-256:
  `7ac28fb666a587233f8aeb63e88b6c702fdb83ab4aceebf906b59fe54c761f50`
- Raw recovery-manifest SHA-256:
  `de235d53d78976e999dea15a15552ebe5181cbb79b721acecbb89806d6f633bb`
- Accepted bootstrap worker commit:
  `a87e0f34bc72c7f57ca6e5dbd22da510324be47f`
- Accepted bootstrap evidence SHA-256:
  `0b010c9d9ddc4618bb222abbf097198ca47c9653adb112486ac3b33127a2c008`

Two nodes are integrated: `dependency-bootstrap-provider` and
`dependency-bootstrap-gate`.

`pilot-contract-foundation-recovery` failed because visible task
`019faceb-2130-77f1-9e3c-d44670dd30a3` entered exact `systemError` before it
created its attempt-1 handoff. Its worker branch remained at the accepted
integration head and contributed no accepted commit or evidence. The other 46
nodes were untouched and blocked only by that failure.

## Cross-machine boundary

Do not copy `.agent-graph/runs/zombio-office-pilot-r4` into the home checkout
and do not invoke `resume` for revision 4. Run state includes absolute paths,
worktree identities, and filesystem bindings from the work computer.

Continue through a mechanically bounded revision-5 successor. The successor
must use `26adb515fdd7f78106e29ac5366d2ca078bc6646` as its immutable base, retain
the accepted bootstrap work already present at that base, recover the failed
foundation work from the preserved source commit and provenance declared by
the revision-4 graph, and continue the 46 untouched nodes. It must not replay
the accepted bootstrap node.

Absolute work-computer paths inside the old graph and manifest are provenance,
not valid home-computer execution paths. The revision-5 planner may replace
only machine-local repository, pnpm-store, temporary-store, and transferred
evidence paths with verified home-computer paths. Product behavior, contracts,
node objectives, acceptance cases, and external authorization boundaries stay
unchanged.

## Install the transferred skills

The separately emailed `codex-parallelization-skills.zip` must have SHA-256:

```text
d38d3def2c6bd82afa747ce24bfe4afe77e46a1a4bd3866153933c59480ebd0e
```

It contains `plan-agent-graph`, `run-agent-graph`, and `run-agent-phases` plus
their schemas and tests. Follow its `INSTALL.md`, restart Codex, and verify the
three skills are available before planning revision 5.

## First home-Codex prompt

Replace `<HOME_REPOSITORY_PATH>` with the canonical cloned repository path and
send this prompt after installing the skills:

```text
[$plan-agent-graph](~/.codex/skills/plan-agent-graph/SKILL.md) — Create ZombIO Office Pilot Readiness revision 5 as a cross-machine mechanical recovery from paused revision 4.

Repository: <HOME_REPOSITORY_PATH>
Plan name: zombio-office-pilot
Revision: 5
Proposed run name: zombio-office-pilot-r5
Immutable base commit: 26adb515fdd7f78106e29ac5366d2ca078bc6646
Source recovery manifest: <HOME_REPOSITORY_PATH>/home-transfer/zombio-office-pilot-r4/recovery-manifest.json
Source approved plan: <HOME_REPOSITORY_PATH>/home-transfer/zombio-office-pilot-r4/plan.md
Source approved graph: <HOME_REPOSITORY_PATH>/home-transfer/zombio-office-pilot-r4/graph.json
Source approval record: <HOME_REPOSITORY_PATH>/home-transfer/zombio-office-pilot-r4/approval.json
Accepted bootstrap evidence: <HOME_REPOSITORY_PATH>/home-transfer/zombio-office-pilot-r4/evidence/dependency-bootstrap-provider/attempt-1.zip

Treat the raw recovery manifest as authoritative. Verify every transferred SHA-256 from SHA256SUMS before planning. Do not reconstruct outcomes, commits, evidence, blockers, contracts, or untouched nodes from prose.

Preserve the accepted dependency-bootstrap provider and gate already integrated at the immutable base. Do not replay them. Recover pilot-contract-foundation-recovery from the preserved source commit and provenance declared in the revision-4 artifacts, then continue the 46 untouched nodes without redoing accepted work.

Replace only machine-local repository, pnpm-store, temporary-store, and transferred-evidence paths with verified home-computer paths. Keep product behavior, contract commands, acceptance cases, deployment boundaries, human gates, and external authorization requirements unchanged. Require clean-checkout bootstrap proof on the home computer before fan-out.

Preserve every pushed prior branch and commit. Do not attempt to resume revision 4, deploy, push, merge, release publicly, execute the graph, or clean up. Present the immutable revision-5 plan, graph, recovery inventory, path-remapping table, proposed resources, plan SHA-256, and graph SHA-256 for explicit approval.
```

Review and explicitly approve revision 5 before invoking `run-agent-graph`.

## External actions remain gated

The transfer does not authorize Render deployment, paid services, credentials,
EAS signing/builds, TestFlight or Google Play submission, workplace approval,
physical-device evidence, an office dry run, a public release, a merge into
`main`, or cleanup. The successor must pause at those existing gates.

Before the home computer executes revision 5, verify this transfer branch and
all `codex/agent-graph/*` refs exist on the private GitHub repository. The work
computer's revision-4 run should then be explicitly abandoned as migrated,
without cleanup or deletion, in a separate `run-agent-graph` request.
