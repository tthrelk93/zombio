import { pathToFileURL } from 'node:url';

import { LOAD_CLI_HELP, parseSimulationConfig } from './config';
import { formatServiceLoadReport, runServiceLoad } from './service-driver';

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length === 0 || argv.includes('--help')) {
    process.stdout.write(`${LOAD_CLI_HELP}\n`);
    return 0;
  }

  try {
    const configuration = parseSimulationConfig(argv);
    const report = await runServiceLoad(configuration);
    process.stdout.write(`${formatServiceLoadReport(report)}\n\nMachine-readable report:\n`);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.status === 'passed' ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`Real-service load failed: ${message}\n`);
    return 1;
  }
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  process.exitCode = await main();
}
