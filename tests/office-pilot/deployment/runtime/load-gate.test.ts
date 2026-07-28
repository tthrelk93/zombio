import { describe, expect, it } from 'vitest';

import {
  pilotLoadGatePassed,
  verifyPilotLoadPair,
  type PilotLoadGateSummary,
} from '../../../../tools/load/src/pilot-deployment';

function summary(profile: 'smoke' | 'benchmark'): PilotLoadGateSummary {
  return {
    schemaVersion: 1,
    profile,
    status: 'passed',
    operations: 100,
    errors: 0,
    ruleViolations: 0,
    coordinateRetentionViolations: 0,
    p95LatencyMs: 50,
    p95BudgetMs: 500,
    p95BudgetPassed: true,
  };
}

describe('pilot load gate', () => {
  it('requires both sealed profiles with zero errors and retention violations', () => {
    const smoke = summary('smoke');
    const benchmark = summary('benchmark');
    expect(() => verifyPilotLoadPair(smoke, benchmark)).not.toThrow();
    expect(pilotLoadGatePassed({ ...benchmark, coordinateRetentionViolations: 1 })).toBe(false);
    expect(() =>
      verifyPilotLoadPair(smoke, { ...benchmark, p95LatencyMs: 501, p95BudgetPassed: false }),
    ).toThrow(/did not pass/u);
  });
});
