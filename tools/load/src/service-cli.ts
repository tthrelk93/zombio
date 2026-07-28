import { pathToFileURL } from 'node:url';

import { LOAD_CLI_HELP, parseSimulationConfig } from './config';
import { writeLoadOperationalFailure } from './operational-events';
import { formatServiceLoadReport, runServiceLoad } from './service-driver';
import type { SimulationConfig } from './types';

export function resolveServiceLoadDispatch(argv: readonly string[]): SimulationConfig {
  return parseSimulationConfig(argv);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length === 0 || argv.includes('--help')) {
    process.stdout.write(`${LOAD_CLI_HELP}\n`);
    return 0;
  }

  try {
    const configuration = resolveServiceLoadDispatch(argv);
    const report = await runServiceLoad(configuration);
    process.stdout.write(`${formatServiceLoadReport(report)}\n\nMachine-readable report:\n`);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.status === 'passed' ? 0 : 1;
  } catch {
    writeLoadOperationalFailure('service-load');
    return 1;
  }
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  process.exitCode = await main();
}
