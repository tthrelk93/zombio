import { SCENARIO_NAMES, type LoadReport } from './types';

export function formatJsonReport(report: LoadReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatTextReport(report: LoadReport): string {
  const lines = [
    `ZombIO load simulation: ${report.status.toUpperCase()}`,
    `Profile: ${report.configuration.profile}; enrolled: ${report.configuration.enrolledPlayers}; active: ${report.configuration.activePlayers}; duration: ${report.configuration.durationSeconds}s`,
    `Reference: ${report.referenceEnvironment.implementation}, ${report.referenceEnvironment.clock} clock, Node ${report.referenceEnvironment.nodeVersion}, ${report.referenceEnvironment.platform}/${report.referenceEnvironment.architecture}`,
    `Latency: p50 ${report.totals.latencyMs.p50}ms; p95 ${report.totals.latencyMs.p95}ms; p99 ${report.totals.latencyMs.p99}ms; budget ${report.totals.p95BudgetMs}ms (${report.totals.p95BudgetPassed ? 'passed' : 'failed'})`,
    `Throughput: ${report.totals.throughputOperationsPerSecond} operations/s; operations: ${report.totals.operations}; errors: ${report.totals.errors}; invariant failures: ${report.totals.invariantFailures}`,
    `Location: ${report.location.batches} rolling batches, ${report.location.samples} samples, ${report.location.samplesPerBatch} samples every ${report.location.intervalSeconds}s`,
    `Gameplay: ${report.gameplay.infectionAttempts} attempts, ${report.gameplay.reversed} reversed, ${report.gameplay.confirmed} confirmed, ${report.gameplay.reconnects} reconnects, ${report.gameplay.notifications} notifications`,
    `Retention: ${report.retention.transientEntriesAfterExpiryProbe} transient entries after TTL probe; ${report.retention.durableCoordinateFieldCount} durable coordinate fields`,
    'Scenarios:',
  ];
  for (const name of SCENARIO_NAMES) {
    const scenario = report.scenarios[name];
    lines.push(
      `  ${name}: ${scenario.operations} operations, ${scenario.errors} errors, p50/p95/p99 ${scenario.latencyMs.p50}/${scenario.latencyMs.p95}/${scenario.latencyMs.p99}ms`,
    );
  }
  if (report.invariants.failures.length > 0) {
    lines.push('Invariant failures:');
    for (const failure of report.invariants.failures) {
      lines.push(`  ${failure.code}: ${failure.message}`);
    }
  }
  return lines.join('\n');
}
