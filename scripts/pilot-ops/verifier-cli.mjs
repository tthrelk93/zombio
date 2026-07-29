import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import {
  probeWithAdapter,
  safeVerifierSummary,
  validateVerifierRecord,
  verifierContract,
} from './verifier-contract.mjs';

function parseArguments(argv, allowAdapter) {
  const result = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (value === undefined || !['--commit', '--record', '--adapter'].includes(flag)) {
      throw new Error('Invalid verifier arguments');
    }
    if (flag === '--adapter' && !allowAdapter) throw new Error('This verifier has no adapter');
    if (Object.hasOwn(result, flag)) throw new Error('Verifier argument was repeated');
    result[flag] = value;
  }
  if (result['--commit'] === undefined || result['--record'] === undefined) {
    throw new Error('Behavior mode requires --commit and --record');
  }
  return result;
}

async function loadRecord(path) {
  const source = await readFile(path, 'utf8');
  let value;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error('Verifier record is not valid JSON');
  }
  return value;
}

async function loadProbeAdapter(specifier) {
  if (specifier === undefined) return undefined;
  const url = specifier.startsWith('file:') ? specifier : pathToFileURL(specifier).href;
  const module = await import(url);
  return module.default ?? module;
}

export async function executeVerifier(verifier, argv, { adapter } = {}) {
  const isContractMode =
    (argv.length === 1 && argv[0] === '--check-contract') ||
    (argv.length === 2 && argv[0] === '--mode' && argv[1] === 'contract');
  if (isContractMode) {
    return verifierContract(verifier);
  }
  const allowAdapter = verifier === 'probe-deployed-environment';
  const options = parseArguments(argv, allowAdapter);
  const record = await loadRecord(options['--record']);
  const expectedCommit = options['--commit'];
  if (allowAdapter && (adapter !== undefined || options['--adapter'] !== undefined)) {
    return probeWithAdapter({
      record,
      expectedCommit,
      adapter: adapter ?? (await loadProbeAdapter(options['--adapter'])),
    });
  }
  validateVerifierRecord(record, { verifier, commitSha: expectedCommit });
  return safeVerifierSummary(record, { verifier, commitSha: expectedCommit });
}

export async function runVerifierMain(verifier, argv) {
  try {
    const result = await executeVerifier(verifier, argv);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch {
    process.stderr.write(`${verifier} failed.\n`);
    process.exitCode = 1;
  }
}
