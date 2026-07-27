import { pathToFileURL } from 'node:url';

import { LOAD_CLI_HELP, parseSimulationConfig } from './config';
import { formatJsonReport, formatTextReport } from './report';
import { runSimulation } from './simulator';

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  if (argv.length === 0 || argv.includes('--help')) {
    process.stdout.write(`${LOAD_CLI_HELP}\n`);
    return 0;
  }

  try {
    const configuration = parseSimulationConfig(argv);
    const report = runSimulation(configuration);
    process.stdout.write(`${formatTextReport(report)}\n\nMachine-readable report:\n`);
    process.stdout.write(`${formatJsonReport(report)}\n`);
    return report.status === 'passed' ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Load simulation failed: ${message}\n\n${LOAD_CLI_HELP}\n`);
    return 1;
  }
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  process.exitCode = main();
}
