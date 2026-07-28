import { pathToFileURL } from 'node:url';

import { runVerifierMain } from './verifier-cli.mjs';

export const VERIFIER = 'verify-eas-internal-builds';

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  await runVerifierMain(VERIFIER, process.argv.slice(2));
}
