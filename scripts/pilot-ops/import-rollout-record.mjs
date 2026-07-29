import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  rolloutRecordSha256,
  safeRolloutSummary,
  serializeRolloutRecord,
  validateRolloutRecord,
} from './rollout-records.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function assertOutsideSourceTree(path) {
  const target = resolve(path);
  const fromRepository = relative(REPOSITORY_ROOT, target);
  if (
    fromRepository === '' ||
    (!fromRepository.startsWith(`..${sep}`) && fromRepository !== '..')
  ) {
    throw new Error('Imported rollout records must stay outside the source tree');
  }
}

export async function importRolloutRecord({ inputPath, outputDirectory, kind, commitSha }) {
  if (!isAbsolute(outputDirectory))
    throw new Error('The rollout record directory must be absolute');
  assertOutsideSourceTree(outputDirectory);
  const input = JSON.parse(await readFile(inputPath, 'utf8'));
  const record = validateRolloutRecord(input, { kind, commitSha });
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const digest = rolloutRecordSha256(record);
  const outputPath = resolve(outputDirectory, `${record.kind}-${digest}.json`);
  await writeFile(outputPath, serializeRolloutRecord(record), {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });
  return {
    ...safeRolloutSummary(record),
    file: basename(outputPath),
    directory: dirname(outputPath),
  };
}

async function main(argv) {
  const values = Object.fromEntries(
    ['--input', '--output-directory', '--kind', '--commit'].map((flag) => {
      const index = argv.indexOf(flag);
      return [flag, index === -1 ? undefined : argv[index + 1]];
    }),
  );
  if (Object.values(values).some((value) => value === undefined)) {
    throw new Error(
      'Usage: import-rollout-record.mjs --input <path> --output-directory <absolute-path> --kind <kind> --commit <sha>',
    );
  }
  const summary = await importRolloutRecord({
    inputPath: values['--input'],
    outputDirectory: values['--output-directory'],
    kind: values['--kind'],
    commitSha: values['--commit'],
  });
  process.stdout.write(`${JSON.stringify({ schemaVersion: 1, imported: summary })}\n`);
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  try {
    await main(process.argv.slice(2));
  } catch {
    process.stderr.write('Rollout record import failed.\n');
    process.exitCode = 1;
  }
}
