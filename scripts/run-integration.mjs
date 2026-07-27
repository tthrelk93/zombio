import { runValidationEntrypoint } from './validation-contracts.mjs';
import { runSealedVitest } from './support/run-sealed-vitest.mjs';

const arguments_ = process.argv.slice(2);
if (arguments_.length === 1 && arguments_[0] === '--check-contract') {
  runValidationEntrypoint('integration', arguments_);
} else if (arguments_.length === 0) {
  process.exitCode = await runSealedVitest();
} else {
  throw new Error('Usage: integration [--check-contract]');
}
