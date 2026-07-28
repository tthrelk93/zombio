import { createHash } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  ROLLOUT_RECORD_KINDS,
  serializeRolloutRecord,
  validateRolloutRecord,
} from './rollout-records.mjs';

const IDENTIFIER = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const COMMIT = /^[0-9a-f]{40}$/u;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function stableMutationKey({ runId, nodeId, commitSha, kind }) {
  if (!IDENTIFIER.test(runId) || !IDENTIFIER.test(nodeId) || !COMMIT.test(commitSha)) {
    throw new Error('Mutation identity is invalid');
  }
  if (!ROLLOUT_RECORD_KINDS.includes(kind)) throw new Error('Mutation record kind is invalid');
  return `zombio-${sha256(`${runId}\n${nodeId}\n${commitSha}\n${kind}\n`)}`;
}

async function readJsonIfPresent(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeOnce(path, value) {
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function executeRolloutRecordMutation({
  intentDirectory,
  runId,
  nodeId,
  commitSha,
  kind,
  desiredRecord,
  adapter,
}) {
  const record = validateRolloutRecord(desiredRecord, { kind, commitSha });
  const idempotencyKey = stableMutationKey({ runId, nodeId, commitSha, kind });
  const desiredSha256 = sha256(serializeRolloutRecord(record));
  await mkdir(intentDirectory, { recursive: true, mode: 0o700 });
  const intentPath = resolve(intentDirectory, `${idempotencyKey}.intent.json`);
  const outcomePath = resolve(intentDirectory, `${idempotencyKey}.outcome.json`);
  const intent = {
    schemaVersion: 1,
    idempotencyKey,
    runId,
    nodeId,
    commitSha,
    kind,
    desiredSha256,
  };

  const priorIntent = await readJsonIfPresent(intentPath);
  if (priorIntent === undefined) {
    await writeOnce(intentPath, intent);
  } else if (JSON.stringify(priorIntent) !== JSON.stringify(intent)) {
    throw new Error('A conflicting mutation intent already exists');
  }

  const priorOutcome = await readJsonIfPresent(outcomePath);
  if (priorOutcome !== undefined) {
    if (priorOutcome.desiredSha256 !== desiredSha256) {
      throw new Error('A conflicting mutation outcome already exists');
    }
    return { action: 'adopted', idempotencyKey, resourceId: priorOutcome.resourceId };
  }

  const existing = await adapter.lookup({ idempotencyKey });
  if (existing !== null && existing.desiredSha256 !== desiredSha256) {
    throw new Error('The provider has a conflicting resource for this idempotency key');
  }
  const action = existing === null ? 'created' : 'adopted';
  const resource = existing ?? (await adapter.create({ idempotencyKey, desiredRecord: record }));
  if (resource.desiredSha256 !== desiredSha256 || !IDENTIFIER.test(resource.resourceId)) {
    throw new Error('The provider mutation result does not match the committed intent');
  }
  await writeOnce(outcomePath, {
    schemaVersion: 1,
    idempotencyKey,
    desiredSha256,
    resourceId: resource.resourceId,
    action,
  });
  return { action, idempotencyKey, resourceId: resource.resourceId };
}
