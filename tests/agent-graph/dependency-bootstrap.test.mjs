import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CONTRACT,
  MARKER_FILE,
  prepareDependencyStore,
  stagingPathFor,
} from "../../scripts/agent-graph/bootstrap-dependency-store.mjs";

async function testRoot(t) {
  const created = await mkdtemp(path.join(os.tmpdir(), "zombio-dependency-bootstrap-test-"));
  const root = await realpath(created);
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

async function fakeSource(root) {
  const source = path.join(root, "source-store");
  await mkdir(path.join(source, "v11", "files", "aa"), { recursive: true });
  await writeFile(path.join(source, "v11", "files", "aa", "payload"), "package payload\n");
  await writeFile(path.join(source, "v11", "index.db"), "index bytes\n");
  await mkdir(path.join(source, "v11", "links"));
  await mkdir(path.join(source, "v11", "projects"));
  return source;
}

async function simulatedOfflineInstall({ storeDir }) {
  await mkdir(path.join(storeDir, "v11", "links"));
  await mkdir(path.join(storeDir, "v11", "projects"));
  await writeFile(path.join(storeDir, "v11", "projects", "generated"), "generated\n");
  await writeFile(path.join(storeDir, "v11", "index.db"), "install metadata changed\n");
}

test("pins the run-owned dependency contract", () => {
  assert.deepEqual(CONTRACT, {
    lockfileSha256:
      "e3c3bbe08c643bc41cd5a4f28e729150799c5a6c993fce454fceab8b2de744de",
    nodeVersion: "22.18.0",
    pnpmVersion: "11.9.0",
    sourceCommit: "33cddee0370039549b87363f39947d90a4554914",
    sourceStore: "/Users/thomas.threlkeld/Library/pnpm/store",
    storeVersion: "v11",
    targetStore: "/private/tmp/zombio-office-pilot-r4-pnpm-store-v11",
  });
});

test("prepares, validates, and adopts only an exact matching target", async (t) => {
  const root = await testRoot(t);
  const sourceStore = await fakeSource(root);
  const targetStore = path.join(root, "target-store");
  let installCount = 0;
  const runOfflineInstall = async (details) => {
    installCount += 1;
    await simulatedOfflineInstall(details);
  };

  const prepared = await prepareDependencyStore({
    runOfflineInstall,
    sourceStore,
    targetStore,
  });
  assert.equal(prepared.adopted, false);
  assert.match(prepared.seedSha256, /^[0-9a-f]{64}$/u);
  assert.equal(installCount, 1);
  assert.deepEqual((await readFile(path.join(targetStore, MARKER_FILE), "utf8")).endsWith("\n"), true);
  await assert.rejects(readFile(path.join(targetStore, "v11", "projects")), /ENOENT/u);

  const adopted = await prepareDependencyStore({
    runOfflineInstall,
    sourceStore,
    targetStore,
  });
  assert.equal(adopted.adopted, true);
  assert.equal(adopted.seedSha256, prepared.seedSha256);
  assert.equal(installCount, 1);

  await writeFile(path.join(targetStore, "v11", "index.db"), "tampered\n");
  await assert.rejects(
    prepareDependencyStore({ runOfflineInstall, sourceStore, targetStore }),
    /does not match the dependency contract/u,
  );
  assert.equal(installCount, 1);
});

test("rejects a symbolic link anywhere in the source files seed", async (t) => {
  const root = await testRoot(t);
  const sourceStore = await fakeSource(root);
  const targetStore = path.join(root, "target-store");
  await symlink(
    path.join(sourceStore, "v11", "index.db"),
    path.join(sourceStore, "v11", "files", "aa", "linked-payload"),
  );

  await assert.rejects(
    prepareDependencyStore({
      runOfflineInstall: simulatedOfflineInstall,
      sourceStore,
      targetStore,
    }),
    /contains a symbolic link/u,
  );
});

test("rejects symbolic-link source, target, and staging path components", async (t) => {
  const root = await testRoot(t);
  const sourceStore = await fakeSource(root);
  const linkedSource = path.join(root, "linked-source");
  await symlink(sourceStore, linkedSource);
  await assert.rejects(
    prepareDependencyStore({
      runOfflineInstall: simulatedOfflineInstall,
      sourceStore: linkedSource,
      targetStore: path.join(root, "source-link-target"),
    }),
    /symbolic-link component/u,
  );

  const targetStore = path.join(root, "linked-target");
  const targetDestination = path.join(root, "target-destination");
  await mkdir(targetDestination);
  await symlink(targetDestination, targetStore);
  await assert.rejects(
    prepareDependencyStore({
      runOfflineInstall: simulatedOfflineInstall,
      sourceStore,
      targetStore,
    }),
    /symbolic-link component/u,
  );

  const stagingTarget = path.join(root, "staging-link-target");
  const stagingDestination = path.join(root, "staging-destination");
  await mkdir(stagingDestination);
  await symlink(stagingDestination, stagingPathFor(stagingTarget));
  await assert.rejects(
    prepareDependencyStore({
      runOfflineInstall: simulatedOfflineInstall,
      sourceStore,
      targetStore: stagingTarget,
    }),
    /symbolic-link component/u,
  );
});

test("refuses an unmarked exact staging directory", async (t) => {
  const root = await testRoot(t);
  const sourceStore = await fakeSource(root);
  const targetStore = path.join(root, "target-store");
  const stagingStore = stagingPathFor(targetStore);
  await mkdir(stagingStore);
  await writeFile(path.join(stagingStore, "unowned"), "do not delete\n");

  await assert.rejects(
    prepareDependencyStore({
      runOfflineInstall: simulatedOfflineInstall,
      sourceStore,
      targetStore,
    }),
    /not marked as bootstrap-owned/u,
  );
  assert.equal(await readFile(path.join(stagingStore, "unowned"), "utf8"), "do not delete\n");
});

test("prunes only its marked staging directory before a retry", async (t) => {
  const root = await testRoot(t);
  const sourceStore = await fakeSource(root);
  const targetStore = path.join(root, "target-store");
  const outsideSentinel = path.join(root, "outside-sentinel");
  let attempt = 0;
  await writeFile(outsideSentinel, "preserve me\n");

  await assert.rejects(
    prepareDependencyStore({
      runOfflineInstall: async ({ storeDir }) => {
        attempt += 1;
        await writeFile(path.join(storeDir, "failed-attempt"), "stale\n");
        await symlink(outsideSentinel, path.join(storeDir, "generated-link"));
        throw new Error("simulated offline failure");
      },
      sourceStore,
      targetStore,
    }),
    /simulated offline failure/u,
  );

  const prepared = await prepareDependencyStore({
    runOfflineInstall: async (details) => {
      attempt += 1;
      await simulatedOfflineInstall(details);
    },
    sourceStore,
    targetStore,
  });
  assert.equal(prepared.adopted, false);
  assert.equal(attempt, 2);
  assert.equal(await readFile(outsideSentinel, "utf8"), "preserve me\n");
  await assert.rejects(readFile(path.join(targetStore, "failed-attempt")), /ENOENT/u);
});
