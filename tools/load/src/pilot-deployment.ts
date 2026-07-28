import type { ServiceLoadReport } from './service-driver';

export interface PilotLoadGateSummary {
  readonly schemaVersion: 1;
  readonly profile: 'smoke' | 'benchmark';
  readonly status: 'passed' | 'failed';
  readonly operations: number;
  readonly errors: number;
  readonly ruleViolations: number;
  readonly coordinateRetentionViolations: number;
  readonly p95LatencyMs: number;
  readonly p95BudgetMs: number;
  readonly p95BudgetPassed: boolean;
}

export function pilotLoadGateSummary(report: ServiceLoadReport): PilotLoadGateSummary {
  return {
    schemaVersion: 1,
    profile: report.configuration.profile,
    status: report.status,
    operations: report.totals.operations,
    errors: report.totals.errors,
    ruleViolations: report.totals.ruleViolations,
    coordinateRetentionViolations: report.totals.coordinateRetentionViolations,
    p95LatencyMs: report.totals.latencyMs.p95,
    p95BudgetMs: report.totals.p95BudgetMs,
    p95BudgetPassed: report.totals.p95BudgetPassed,
  };
}

export function pilotLoadGatePassed(summary: PilotLoadGateSummary): boolean {
  return (
    summary.status === 'passed' &&
    summary.operations > 0 &&
    summary.errors === 0 &&
    summary.ruleViolations === 0 &&
    summary.coordinateRetentionViolations === 0 &&
    summary.p95BudgetPassed &&
    summary.p95LatencyMs <= summary.p95BudgetMs
  );
}

export function verifyPilotLoadPair(
  smoke: PilotLoadGateSummary,
  benchmark: PilotLoadGateSummary,
): void {
  if (smoke.profile !== 'smoke' || benchmark.profile !== 'benchmark') {
    throw new Error('Pilot load evidence must contain smoke and benchmark profiles in order');
  }
  if (!pilotLoadGatePassed(smoke) || !pilotLoadGatePassed(benchmark)) {
    throw new Error('Pilot load evidence did not pass the sealed acceptance thresholds');
  }
}
