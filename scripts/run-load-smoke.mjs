import process from 'node:process';

import { runValidationEntrypoint } from './validation-contracts.mjs';

runValidationEntrypoint('load-smoke', process.argv.slice(2));
