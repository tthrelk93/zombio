import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { safeRolloutSummary, validateRolloutRecord } from './rollout-records.mjs';

export async function verifyRolloutRecordFiles(paths, expectedCommit) {
  if (paths.length === 0) throw new Error('At least one rollout record is required');
  const summaries = [];
  for (const path of paths) {
    const record = JSON.parse(await readFile(path, 'utf8'));
    validateRolloutRecord(record, { commitSha: expectedCommit });
    summaries.push(safeRolloutSummary(record));
  }
  return summaries.sort((left, right) => left.kind.localeCompare(right.kind));
}

async function main(argv) {
  const commitIndex = argv.indexOf('--commit');
  if (commitIndex === -1 || argv[commitIndex + 1] === undefined) {
    throw new Error('Usage: verify-rollout-records.mjs --commit <sha> <record...>');
  }
  const expectedCommit = argv[commitIndex + 1];
  const paths = argv.filter((_, index) => index !== commitIndex && index !== commitIndex + 1);
  const records = await verifyRolloutRecordFiles(paths, expectedCommit);
  process.stdout.write(`${JSON.stringify({ schemaVersion: 1, records })}\n`);
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  try {
    await main(process.argv.slice(2));
  } catch {
    process.stderr.write('Rollout record verification failed.\n');
    process.exitCode = 1;
  }
}
