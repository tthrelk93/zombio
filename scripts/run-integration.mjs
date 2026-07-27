import { runValidationEntrypoint } from './validation-contracts.mjs';

runValidationEntrypoint('integration', process.argv.slice(2));
