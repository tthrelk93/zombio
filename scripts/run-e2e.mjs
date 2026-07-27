import { runValidationEntrypoint } from './validation-contracts.mjs';
import { runSealedPlaywright } from './support/run-sealed-playwright.mjs';

const arguments_ = process.argv.slice(2);
if (arguments_.length === 1 && arguments_[0] === '--check-contract') {
  runValidationEntrypoint('end-to-end', arguments_);
} else if (arguments_.length === 0) {
  process.exitCode = await runSealedPlaywright();
} else {
  throw new Error('Usage: end-to-end [--check-contract]');
}
