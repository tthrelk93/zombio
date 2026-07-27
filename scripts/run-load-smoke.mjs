import { runValidationEntrypoint } from './validation-contracts.mjs';

runValidationEntrypoint('load-smoke', process.argv.slice(2));
