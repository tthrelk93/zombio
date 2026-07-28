import process from 'node:process';

import { runValidationEntrypoint } from './validation-contracts.mjs';

runValidationEntrypoint('office-pilot-integration', process.argv.slice(2));
