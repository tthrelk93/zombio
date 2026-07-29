#!/usr/bin/env node

import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const CONTRACT = Object.freeze({
  lockfileSha256:
    "e3c3bbe08c643bc41cd5a4f28e729150799c5a6c993fce454fceab8b2de744de",
  nodeVersion: "22.18.0",
  pnpmVersion: "11.9.0",
  sourceCommit: "33cddee0370039549b87363f39947d90a4554914",
  sourceStore: "/Users/thomas.threlkeld/Library/pnpm/store",
  storeVersion: "v11",
  targetStore: "/private/tmp/zombio-office-pilot-r4-pnpm-store-v11",
});

export const MARKER_FILE = ".zombio-dependency-bootstrap.json";

const MARKER_OWNER = "zombio-agent-graph-dependency-bootstrap";
const MARKER_SCHEMA_VERSION = 1;
const MAX_MARKER_BYTES = 64 * 1024;
const SEED_INDEX_BACKUP = ".zombio-dependency-bootstrap-index.seed";
const STAGING_SUFFIX = ".staging";
const SHA256_RE = /^[0-9a-f]{64}$/u;

function fail(message) {
  throw new Error(`dependency bootstrap: ${message}`);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function sortJson(value) {
  if (Array.isArray(value)) {
    return value.map(sortJson);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortJson(value[key])]),
    );
  }
  return value;
}

function canonicalJson(value) {
  return `${JSON.stringify(sortJson(value))}\n`;
}

function hasExactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort())
  );
}

function assertContractShape(contract) {
  if (
    contract.nodeVersion !== "22.18.0" ||
    contract.pnpmVersion !== "11.9.0" ||
    contract.storeVersion !== "v11" ||
    !/^[0-9a-f]{40}$/u.test(contract.sourceCommit) ||
    !SHA256_RE.test(contract.lockfileSha256)
  ) {
    fail("invalid dependency contract");
  }
}

async function pathStatusWithoutSymlinks(absolutePath, { allowMissingLeaf }) {
  if (!path.isAbsolute(absolutePath) || path.resolve(absolutePath) !== absolutePath) {
    fail("paths must be absolute and normalized");
  }
  const parsed = path.parse(absolutePath);
  if (absolutePath === parsed.root) {
    fail("a filesystem root cannot be used as a store path");
  }

  const components = absolutePath.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (let index = 0; index < components.length; index += 1) {
    current = path.join(current, components[index]);
    let entry;
    try {
      entry = await lstat(current);
    } catch (error) {
      if (
        error?.code === "ENOENT" &&
        allowMissingLeaf &&
        index === components.length - 1
      ) {
        return { exists: false };
      }
      throw error;
    }
    if (entry.isSymbolicLink()) {
      fail("a store path contains a symbolic-link component");
    }
    if (index < components.length - 1 && !entry.isDirectory()) {
      fail("a store path ancestor is not a directory");
    }
    if (index === components.length - 1) {
      return { exists: true, stat: entry };
    }
  }
  fail("could not inspect store path");
}

async function scanTree(root, relativeRoot) {
  const entries = [];

  async function visit(directory, relativeDirectory) {
    const names = (await readdir(directory)).sort();
    for (const name of names) {
      const fullPath = path.join(directory, name);
      const relativePath = path.posix.join(relativeDirectory, name);
      const entry = await lstat(fullPath, { bigint: true });
      if (entry.isSymbolicLink()) {
        fail("the store seed contains a symbolic link");
      }
      if (entry.isDirectory()) {
        entries.push({ fullPath, kind: "directory", relativePath, stat: entry });
        await visit(fullPath, relativePath);
      } else if (entry.isFile()) {
        entries.push({ fullPath, kind: "file", relativePath, stat: entry });
      } else {
        fail("the store seed contains a non-regular filesystem entry");
      }
    }
  }

  await visit(root, relativeRoot);
  return entries;
}

function sameFileIdentity(left, right) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs
  );
}

async function inspectSeed(storeRoot) {
  const versionPath = path.join(storeRoot, "v11");
  const filesPath = path.join(versionPath, "files");
  const indexPath = path.join(versionPath, "index.db");

  const versionStat = await lstat(versionPath);
  const filesStat = await lstat(filesPath);
  const indexStat = await lstat(indexPath, { bigint: true });
  if (
    versionStat.isSymbolicLink() ||
    filesStat.isSymbolicLink() ||
    indexStat.isSymbolicLink()
  ) {
    fail("the store seed contains a symbolic link");
  }
  if (!versionStat.isDirectory() || !filesStat.isDirectory() || !indexStat.isFile()) {
    fail("the source store must contain regular v11/files and v11/index.db entries");
  }

  return [
    { fullPath: filesPath, kind: "directory", relativePath: "v11/files", stat: null },
    ...(await scanTree(filesPath, "v11/files")),
    { fullPath: indexPath, kind: "file", relativePath: "v11/index.db", stat: indexStat },
  ];
}

function updateDigestField(hash, value) {
  const bytes = Buffer.from(String(value), "utf8");
  hash.update(String(bytes.length));
  hash.update(":");
  hash.update(bytes);
  hash.update("\0");
}

async function hashRegularFile(hash, entry) {
  const handle = await open(
    entry.fullPath,
    fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0),
  );
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) {
      fail("the store seed changed while it was being read");
    }
    if (entry.stat !== null && !sameFileIdentity(before, entry.stat)) {
      fail("the store seed changed while it was being read");
    }
    updateDigestField(hash, before.size);
    updateDigestField(hash, before.mode & 0o777n);
    const stream = handle.createReadStream({ autoClose: false });
    for await (const chunk of stream) {
      hash.update(chunk);
    }
    const after = await handle.stat({ bigint: true });
    if (!sameFileIdentity(before, after)) {
      fail("the store seed changed while it was being read");
    }
  } finally {
    await handle.close();
  }
}

async function seedDigest(entries) {
  const hash = createHash("sha256");
  hash.update("zombio-pnpm-store-seed-v1\0");
  for (const entry of entries) {
    updateDigestField(hash, entry.kind);
    updateDigestField(hash, entry.relativePath);
    if (entry.kind === "file") {
      await hashRegularFile(hash, entry);
    }
  }
  return hash.digest("hex");
}

async function cloneSeed(entries, stagingRoot) {
  await mkdir(path.join(stagingRoot, "v11"), { mode: 0o700 });
  await mkdir(path.join(stagingRoot, "v11", "files"), { mode: 0o700 });

  for (const entry of entries) {
    if (entry.relativePath === "v11/files") {
      continue;
    }
    const destination = path.join(stagingRoot, ...entry.relativePath.split("/"));
    if (entry.kind === "directory") {
      await mkdir(destination, { mode: 0o700 });
      continue;
    }

    const before = await lstat(entry.fullPath, { bigint: true });
    if (!before.isFile() || !sameFileIdentity(before, entry.stat)) {
      fail("the store seed changed while it was being cloned");
    }
    await copyFile(entry.fullPath, destination, fsConstants.COPYFILE_FICLONE);
    await chmod(destination, Number(before.mode & 0o777n));
    const sourceAfter = await lstat(entry.fullPath, { bigint: true });
    const destinationStat = await lstat(destination, { bigint: true });
    if (
      !sameFileIdentity(before, sourceAfter) ||
      !destinationStat.isFile() ||
      destinationStat.size !== before.size
    ) {
      fail("the store seed changed while it was being cloned");
    }
  }
}

async function preserveSeedIndex(stagingRoot) {
  const indexPath = path.join(stagingRoot, "v11", "index.db");
  const backupPath = path.join(stagingRoot, SEED_INDEX_BACKUP);
  const indexStat = await lstat(indexPath, { bigint: true });
  if (!indexStat.isFile() || indexStat.isSymbolicLink()) {
    fail("the cloned store index is not a regular file");
  }
  await copyFile(
    indexPath,
    backupPath,
    fsConstants.COPYFILE_EXCL | fsConstants.COPYFILE_FICLONE,
  );
  await chmod(backupPath, Number(indexStat.mode & 0o777n));
}

async function restoreSeedIndex(stagingRoot) {
  const backupPath = path.join(stagingRoot, SEED_INDEX_BACKUP);
  const backupStat = await lstat(backupPath);
  if (backupStat.isSymbolicLink() || !backupStat.isFile()) {
    fail("the preserved store index is not a regular file");
  }
  await rename(backupPath, path.join(stagingRoot, "v11", "index.db"));
}

function targetPathSha256(targetStore) {
  return sha256(Buffer.from(targetStore, "utf8"));
}

function stagingMarker(targetStore) {
  return {
    owner: MARKER_OWNER,
    schemaVersion: MARKER_SCHEMA_VERSION,
    state: "staging",
    targetPathSha256: targetPathSha256(targetStore),
  };
}

function readyMarker(targetStore, metadata) {
  return {
    metadata,
    metadataSha256: sha256(Buffer.from(canonicalJson(metadata), "utf8")),
    owner: MARKER_OWNER,
    schemaVersion: MARKER_SCHEMA_VERSION,
    state: "ready",
    targetPathSha256: targetPathSha256(targetStore),
  };
}

async function writeCanonicalExclusive(filePath, value) {
  const handle = await open(filePath, "wx", 0o600);
  try {
    await handle.writeFile(canonicalJson(value), "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function replaceMarker(stagingRoot, value) {
  const markerPath = path.join(stagingRoot, MARKER_FILE);
  const nextPath = `${markerPath}.next`;
  await writeCanonicalExclusive(nextPath, value);
  await rename(nextPath, markerPath);
}

async function readCanonicalMarker(root) {
  const markerPath = path.join(root, MARKER_FILE);
  const markerStat = await lstat(markerPath);
  if (markerStat.isSymbolicLink() || !markerStat.isFile()) {
    fail("the bootstrap marker is not a regular file");
  }
  if (markerStat.size <= 0 || markerStat.size > MAX_MARKER_BYTES) {
    fail("the bootstrap marker has an invalid size");
  }
  const encoded = await readFile(markerPath, "utf8");
  let marker;
  try {
    marker = JSON.parse(encoded);
  } catch {
    fail("the bootstrap marker is not valid JSON");
  }
  if (canonicalJson(marker) !== encoded) {
    fail("the bootstrap marker is not canonical JSON");
  }
  return marker;
}

function isOwnedMarker(marker, targetStore) {
  const common =
    marker?.owner === MARKER_OWNER &&
    marker?.schemaVersion === MARKER_SCHEMA_VERSION &&
    marker?.targetPathSha256 === targetPathSha256(targetStore);
  if (!common) {
    return false;
  }
  if (marker.state === "staging") {
    return hasExactKeys(marker, [
      "owner",
      "schemaVersion",
      "state",
      "targetPathSha256",
    ]);
  }
  return (
    marker.state === "ready" &&
    hasExactKeys(marker, [
      "metadata",
      "metadataSha256",
      "owner",
      "schemaVersion",
      "state",
      "targetPathSha256",
    ])
  );
}

async function pruneOwnedStaging(stagingRoot, targetStore) {
  const status = await pathStatusWithoutSymlinks(stagingRoot, { allowMissingLeaf: true });
  if (!status.exists) {
    return;
  }
  if (!status.stat.isDirectory()) {
    fail("the exact staging path exists and is not a directory");
  }
  let marker;
  try {
    marker = await readCanonicalMarker(stagingRoot);
  } catch (error) {
    if (error?.code === "ENOENT") {
      fail("the exact staging path is not marked as bootstrap-owned");
    }
    throw error;
  }
  if (!isOwnedMarker(marker, targetStore)) {
    fail("the exact staging path is not marked as bootstrap-owned");
  }
  await rm(stagingRoot, { recursive: true, force: false });
}

async function assertExactReadyLayout(storeRoot) {
  const rootNames = (await readdir(storeRoot)).sort();
  if (JSON.stringify(rootNames) !== JSON.stringify([MARKER_FILE, "v11"].sort())) {
    fail("the prepared target has unexpected root entries");
  }
  const versionNames = (await readdir(path.join(storeRoot, "v11"))).sort();
  if (JSON.stringify(versionNames) !== JSON.stringify(["files", "index.db"].sort())) {
    fail("the prepared target has unexpected v11 entries");
  }
}

function expectedMetadata(contract, digest) {
  return {
    lockfileSha256: contract.lockfileSha256,
    nodeVersion: contract.nodeVersion,
    pnpmVersion: contract.pnpmVersion,
    schemaVersion: MARKER_SCHEMA_VERSION,
    seedSha256: digest,
    sourceCommit: contract.sourceCommit,
    storeVersion: contract.storeVersion,
  };
}

async function validateReadyStore(storeRoot, targetStore, contract) {
  const status = await pathStatusWithoutSymlinks(storeRoot, { allowMissingLeaf: false });
  if (!status.exists || !status.stat.isDirectory()) {
    fail("the prepared target is not a real directory");
  }
  await assertExactReadyLayout(storeRoot);
  const marker = await readCanonicalMarker(storeRoot);
  if (!isOwnedMarker(marker, targetStore) || marker.state !== "ready") {
    fail("the prepared target does not have an exact ready marker");
  }
  if (!SHA256_RE.test(marker.metadataSha256)) {
    fail("the prepared target has an invalid metadata digest");
  }
  if (sha256(Buffer.from(canonicalJson(marker.metadata), "utf8")) !== marker.metadataSha256) {
    fail("the prepared target metadata digest does not match");
  }
  const entries = await inspectSeed(storeRoot);
  const digest = await seedDigest(entries);
  const expected = expectedMetadata(contract, digest);
  if (canonicalJson(marker.metadata) !== canonicalJson(expected)) {
    fail("the prepared target does not match the dependency contract");
  }
  return { digest, marker };
}

async function removeInstallMetadata(stagingRoot) {
  const rootNames = (await readdir(stagingRoot)).sort();
  const allowedRoot = new Set([MARKER_FILE, "v11"]);
  for (const name of rootNames) {
    if (!allowedRoot.has(name)) {
      fail("the offline install wrote an unexpected store-root entry");
    }
  }

  const versionRoot = path.join(stagingRoot, "v11");
  const versionNames = (await readdir(versionRoot)).sort();
  const allowedVersion = new Set(["files", "index.db", "links", "projects"]);
  for (const name of versionNames) {
    if (!allowedVersion.has(name)) {
      fail("the offline install wrote an unexpected v11 store entry");
    }
  }
  for (const generatedName of ["links", "projects"]) {
    const generatedPath = path.join(versionRoot, generatedName);
    if (versionNames.includes(generatedName)) {
      const generatedStat = await lstat(generatedPath);
      if (generatedStat.isSymbolicLink() || !generatedStat.isDirectory()) {
        fail("the offline install wrote invalid generated store metadata");
      }
      await rm(generatedPath, { recursive: true, force: false });
    }
  }
}

export function stagingPathFor(targetStore) {
  return `${targetStore}${STAGING_SUFFIX}`;
}

export async function prepareDependencyStore({
  contract = CONTRACT,
  runOfflineInstall,
  sourceStore,
  targetStore,
}) {
  assertContractShape(contract);
  if (typeof runOfflineInstall !== "function") {
    fail("an offline-install validator is required");
  }
  await pathStatusWithoutSymlinks(sourceStore, { allowMissingLeaf: false });
  const targetStatus = await pathStatusWithoutSymlinks(targetStore, {
    allowMissingLeaf: true,
  });
  const stagingRoot = stagingPathFor(targetStore);
  const stagingStatus = await pathStatusWithoutSymlinks(stagingRoot, {
    allowMissingLeaf: true,
  });

  if (targetStatus.exists) {
    const validated = await validateReadyStore(targetStore, targetStore, contract);
    if (stagingStatus.exists) {
      await pruneOwnedStaging(stagingRoot, targetStore);
    }
    return { adopted: true, seedSha256: validated.digest };
  }

  if (stagingStatus.exists) {
    await pruneOwnedStaging(stagingRoot, targetStore);
  }

  await mkdir(stagingRoot, { mode: 0o700 });
  await writeCanonicalExclusive(path.join(stagingRoot, MARKER_FILE), stagingMarker(targetStore));

  const sourceEntries = await inspectSeed(sourceStore);
  const sourceDigest = await seedDigest(sourceEntries);
  await cloneSeed(sourceEntries, stagingRoot);
  const clonedEntries = await inspectSeed(stagingRoot);
  if ((await seedDigest(clonedEntries)) !== sourceDigest) {
    fail("the cloned store seed digest does not match the source");
  }

  await preserveSeedIndex(stagingRoot);
  await runOfflineInstall({ sourceCommit: contract.sourceCommit, storeDir: stagingRoot });
  await restoreSeedIndex(stagingRoot);
  await removeInstallMetadata(stagingRoot);
  await assertExactReadyLayoutAfterMarker(stagingRoot);
  const validatedEntries = await inspectSeed(stagingRoot);
  const validatedDigest = await seedDigest(validatedEntries);
  if (validatedDigest !== sourceDigest) {
    fail("the offline install changed the immutable store seed");
  }

  const metadata = expectedMetadata(contract, validatedDigest);
  await replaceMarker(stagingRoot, readyMarker(targetStore, metadata));
  await validateReadyStore(stagingRoot, targetStore, contract);

  const targetBeforeRename = await pathStatusWithoutSymlinks(targetStore, {
    allowMissingLeaf: true,
  });
  if (targetBeforeRename.exists) {
    fail("the target appeared while the store was being prepared");
  }
  await rename(stagingRoot, targetStore);
  await validateReadyStore(targetStore, targetStore, contract);
  return { adopted: false, seedSha256: validatedDigest };
}

async function assertExactReadyLayoutAfterMarker(stagingRoot) {
  const rootNames = (await readdir(stagingRoot)).sort();
  if (JSON.stringify(rootNames) !== JSON.stringify([MARKER_FILE, "v11"].sort())) {
    fail("the validated staging store has unexpected root entries");
  }
  const versionNames = (await readdir(path.join(stagingRoot, "v11"))).sort();
  if (JSON.stringify(versionNames) !== JSON.stringify(["files", "index.db"].sort())) {
    fail("the validated staging store has unexpected v11 entries");
  }
}

async function runCommand(command, args, options = {}) {
  const { capture = false, cwd, env = process.env } = options;
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    const stdout = [];
    const stderr = [];
    if (capture) {
      child.stdout.on("data", (chunk) => stdout.push(chunk));
      child.stderr.on("data", (chunk) => stderr.push(chunk));
    }
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code !== 0) {
        const detail = capture ? Buffer.concat(stderr).toString("utf8").trim() : "";
        reject(
          new Error(
            `${command} failed${signal ? ` with signal ${signal}` : ` with exit code ${code}`}${detail ? `: ${detail}` : ""}`,
          ),
        );
        return;
      }
      resolve(capture ? Buffer.concat(stdout) : Buffer.alloc(0));
    });
  });
}

async function gitOutput(repoRoot, args) {
  return await runCommand("git", ["-C", repoRoot, ...args], {
    capture: true,
    cwd: repoRoot,
  });
}

async function locateRepository() {
  const output = await runCommand("git", ["rev-parse", "--show-toplevel"], {
    capture: true,
    cwd: process.cwd(),
  });
  const repoRoot = output.toString("utf8").trim();
  const status = await pathStatusWithoutSymlinks(repoRoot, { allowMissingLeaf: false });
  if (!status.stat.isDirectory()) {
    fail("the repository root is not a real directory");
  }
  return repoRoot;
}

async function verifyToolchain() {
  if (process.versions.node !== CONTRACT.nodeVersion) {
    fail(`Node ${CONTRACT.nodeVersion} is required`);
  }
  const pnpmVersion = (
    await runCommand("pnpm", ["--version"], {
      capture: true,
      cwd: process.cwd(),
      env: { ...process.env, COREPACK_ENABLE_NETWORK: "0" },
    })
  )
    .toString("utf8")
    .trim();
  if (pnpmVersion !== CONTRACT.pnpmVersion) {
    fail(`pnpm ${CONTRACT.pnpmVersion} is required`);
  }
}

async function verifySourceContract(repoRoot) {
  const objectType = (
    await gitOutput(repoRoot, ["cat-file", "-t", `${CONTRACT.sourceCommit}^{commit}`])
  )
    .toString("utf8")
    .trim();
  if (objectType !== "commit") {
    fail("the bound source commit is unavailable");
  }

  const lockfile = await gitOutput(repoRoot, [
    "show",
    `${CONTRACT.sourceCommit}:pnpm-lock.yaml`,
  ]);
  if (sha256(lockfile) !== CONTRACT.lockfileSha256) {
    fail("the bound lockfile digest does not match");
  }

  const packageBytes = await gitOutput(repoRoot, [
    "show",
    `${CONTRACT.sourceCommit}:package.json`,
  ]);
  let manifest;
  try {
    manifest = JSON.parse(packageBytes.toString("utf8"));
  } catch {
    fail("the bound package manifest is not valid JSON");
  }
  if (
    manifest?.engines?.node !== CONTRACT.nodeVersion ||
    manifest?.packageManager !== `pnpm@${CONTRACT.pnpmVersion}`
  ) {
    fail("the bound package manifest does not pin the required toolchain");
  }
}

async function safeRemoveCheckout(checkoutRoot, parentRoot) {
  if (
    path.dirname(checkoutRoot) !== parentRoot ||
    !path.basename(checkoutRoot).startsWith(".zombio-dependency-checkout-")
  ) {
    fail("refusing to remove an unexpected checkout path");
  }
  const checkoutStat = await lstat(checkoutRoot);
  if (checkoutStat.isSymbolicLink() || !checkoutStat.isDirectory()) {
    fail("refusing to remove a non-directory checkout path");
  }
  await rm(checkoutRoot, { recursive: true, force: false });
}

async function runProductionOfflineInstall(repoRoot, { sourceCommit, storeDir }) {
  const checkoutParent = path.dirname(storeDir);
  const checkoutRoot = await mkdtemp(
    path.join(checkoutParent, ".zombio-dependency-checkout-"),
  );
  try {
    await runCommand("git", ["init", "--quiet", checkoutRoot], {
      cwd: checkoutParent,
    });
    await runCommand(
      "git",
      [
        "-C",
        checkoutRoot,
        "fetch",
        "--quiet",
        "--no-tags",
        "--depth=1",
        repoRoot,
        sourceCommit,
      ],
      { cwd: checkoutRoot },
    );
    await runCommand("git", ["-C", checkoutRoot, "checkout", "--quiet", "--detach", "FETCH_HEAD"], {
      cwd: checkoutRoot,
    });
    const checkoutCommit = (
      await gitOutput(checkoutRoot, ["rev-parse", "HEAD"])
    )
      .toString("utf8")
      .trim();
    if (checkoutCommit !== sourceCommit) {
      fail("the isolated checkout is not at the bound source commit");
    }
    const cleanBefore = await gitOutput(checkoutRoot, [
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
    ]);
    if (cleanBefore.length !== 0) {
      fail("the isolated checkout is not initially clean");
    }
    if (sha256(await readFile(path.join(checkoutRoot, "pnpm-lock.yaml"))) !== CONTRACT.lockfileSha256) {
      fail("the isolated checkout lockfile digest does not match");
    }

    const isolatedEnvironment = {
      ...process.env,
      CI: "1",
      COREPACK_ENABLE_NETWORK: "0",
      npm_config_offline: "true",
      PNPM_DISABLE_SELF_UPDATE_CHECK: "1",
    };
    await runCommand(
      "pnpm",
      [
        "install",
        "--offline",
        "--frozen-lockfile",
        "--store-dir",
        storeDir,
        "--virtual-store-dir",
        "node_modules/.pnpm",
      ],
      { cwd: checkoutRoot, env: isolatedEnvironment },
    );

    const trackedAfter = await gitOutput(checkoutRoot, [
      "status",
      "--porcelain=v1",
      "--untracked-files=no",
    ]);
    if (trackedAfter.length !== 0) {
      fail("the exact offline install changed tracked checkout content");
    }
    if (sha256(await readFile(path.join(checkoutRoot, "pnpm-lock.yaml"))) !== CONTRACT.lockfileSha256) {
      fail("the exact offline install changed the lockfile digest");
    }
  } finally {
    await safeRemoveCheckout(checkoutRoot, checkoutParent);
  }
}

function parseCli(argv) {
  if (argv.length === 1 && argv[0] === "--check-contract") {
    return { mode: "check" };
  }
  if (argv[0] !== "--prepare") {
    fail("use --check-contract or --prepare");
  }
  const values = new Map();
  for (let index = 1; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined || values.has(key)) {
      fail("invalid or duplicate prepare argument");
    }
    values.set(key, value);
  }
  if (
    values.size !== 3 ||
    !values.has("--source-store") ||
    !values.has("--target-store") ||
    !values.has("--source-commit")
  ) {
    fail("prepare requires exact source-store, target-store, and source-commit arguments");
  }
  return {
    mode: "prepare",
    sourceCommit: values.get("--source-commit"),
    sourceStore: values.get("--source-store"),
    targetStore: values.get("--target-store"),
  };
}

async function main() {
  const cli = parseCli(process.argv.slice(2));
  await verifyToolchain();
  const repoRoot = await locateRepository();
  await verifySourceContract(repoRoot);

  if (cli.mode === "check") {
    process.stdout.write(
      `${canonicalJson({
        lockfileSha256: CONTRACT.lockfileSha256,
        nodeVersion: CONTRACT.nodeVersion,
        pnpmVersion: CONTRACT.pnpmVersion,
        sourceCommit: CONTRACT.sourceCommit,
        status: "contract-valid",
        storeVersion: CONTRACT.storeVersion,
      })}`,
    );
    return;
  }

  if (
    cli.sourceStore !== CONTRACT.sourceStore ||
    cli.targetStore !== CONTRACT.targetStore ||
    cli.sourceCommit !== CONTRACT.sourceCommit
  ) {
    fail("prepare arguments do not match the run-owned dependency contract");
  }
  const result = await prepareDependencyStore({
    contract: CONTRACT,
    runOfflineInstall: async (details) => {
      await runProductionOfflineInstall(repoRoot, details);
    },
    sourceStore: cli.sourceStore,
    targetStore: cli.targetStore,
  });
  process.stdout.write(
    canonicalJson({
      lockfileSha256: CONTRACT.lockfileSha256,
      seedSha256: result.seedSha256,
      sourceCommit: CONTRACT.sourceCommit,
      status: result.adopted ? "adopted" : "prepared",
    }),
  );
}

const invokedPath = process.argv[1] ? pathToFileURL(await realpath(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
