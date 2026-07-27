import {
  SCENARIO_NAMES,
  type LatencySummary,
  type ScenarioName,
  type ScenarioReport,
} from './types';

interface MutableScenarioMetrics {
  operations: number;
  errors: number;
  latencies: number[];
}

export function percentile(values: readonly number[], requestedPercentile: number): number {
  if (values.length === 0) {
    return 0;
  }
  if (requestedPercentile < 0 || requestedPercentile > 100) {
    throw new RangeError('Percentile must be between 0 and 100');
  }
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(0, Math.ceil((requestedPercentile / 100) * sorted.length) - 1);
  return sorted[rank] as number;
}

export function summarizeLatencies(values: readonly number[]): LatencySummary {
  let maximum = 0;
  for (const value of values) {
    maximum = Math.max(maximum, value);
  }
  return {
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    maximum,
  };
}

export class MetricsRecorder {
  private readonly scenarios = new Map<ScenarioName, MutableScenarioMetrics>();

  constructor() {
    for (const scenario of SCENARIO_NAMES) {
      this.scenarios.set(scenario, { operations: 0, errors: 0, latencies: [] });
    }
  }

  record(scenario: ScenarioName, latencyMs: number, error = false): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) {
      throw new RangeError('Latency must be a non-negative finite number');
    }
    const metrics = this.scenarios.get(scenario);
    if (metrics === undefined) {
      throw new Error(`Unknown scenario: ${scenario}`);
    }
    metrics.operations += 1;
    metrics.errors += error ? 1 : 0;
    metrics.latencies.push(latencyMs);
  }

  report(): {
    scenarios: Readonly<Record<ScenarioName, ScenarioReport>>;
    operations: number;
    errors: number;
    latencyMs: LatencySummary;
  } {
    const allLatencies: number[] = [];
    let operations = 0;
    let errors = 0;
    const scenarios = {} as Record<ScenarioName, ScenarioReport>;
    for (const scenario of SCENARIO_NAMES) {
      const metrics = this.scenarios.get(scenario) as MutableScenarioMetrics;
      operations += metrics.operations;
      errors += metrics.errors;
      for (const latency of metrics.latencies) {
        allLatencies.push(latency);
      }
      scenarios[scenario] = {
        operations: metrics.operations,
        errors: metrics.errors,
        latencyMs: summarizeLatencies(metrics.latencies),
      };
    }
    return { scenarios, operations, errors, latencyMs: summarizeLatencies(allLatencies) };
  }
}
