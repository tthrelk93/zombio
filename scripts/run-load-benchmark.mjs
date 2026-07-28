import process from 'node:process';

import { runValidationEntrypoint } from './validation-contracts.mjs';

runValidationEntrypoint('load-benchmark', process.argv.slice(2));
