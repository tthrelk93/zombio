import { describe, expect, it } from 'vitest';

import { defaultSimulationConfig, parseSimulationConfig } from '../src/config';
import { RuleOracle } from '../src/gameplay';
import { containsCoordinateFields } from '../src/invariants';
import { percentile } from '../src/metrics';
import { runServiceLoad } from '../src/service-driver';
import { runSimulation } from '../src/simulator';

describe('load simulation configuration', () => {
  it('accepts the declared deterministic smoke command', () => {
    expect(
      parseSimulationConfig([
        'smoke',
        '--players',
        '100',
        '--active',
        '25',
        '--duration-seconds',
        '30',
      ]),
    ).toEqual(defaultSimulationConfig('smoke'));
  });

  it('defines the final benchmark profile', () => {
    expect(defaultSimulationConfig('benchmark')).toMatchObject({
      enrolledPlayers: 10_000,
      activePlayers: 2_000,
      durationSeconds: 1_800,
      p95BudgetMs: 500,
    });
    expect(parseSimulationConfig(['full'])).toEqual(defaultSimulationConfig('benchmark'));
  });

  it('rejects an active population larger than enrollment', () => {
    expect(() => parseSimulationConfig(['smoke', '--players', '10', '--active', '11'])).toThrow(
      '--active cannot exceed --players',
    );
  });
});

describe('deterministic simulator', () => {
  it('generates exactly one rolling three-sample batch per interval and active player', () => {
    const report = runSimulation(defaultSimulationConfig('smoke'));

    expect(report.location).toEqual({
      batches: 75,
      samples: 225,
      intervalSeconds: 10,
      samplesPerBatch: 3,
    });
    expect(report.scenarios.location.operations).toBe(75);
    expect(report.status).toBe('passed');
  });

  it('is repeatable and reports every required aggregate', () => {
    const first = runSimulation(defaultSimulationConfig('smoke'));
    const second = runSimulation(defaultSimulationConfig('smoke'));

    expect(second).toEqual(first);
    expect(first.totals).toMatchObject({
      errors: 0,
      invariantFailures: 0,
      p95BudgetPassed: true,
    });
    expect(first.totals.latencyMs.p50).toBeGreaterThan(0);
    expect(first.totals.latencyMs.p95).toBeGreaterThanOrEqual(first.totals.latencyMs.p50);
    expect(first.totals.latencyMs.p99).toBeGreaterThanOrEqual(first.totals.latencyMs.p95);
    expect(first.totals.throughputOperationsPerSecond).toBeGreaterThan(0);
  });

  it('expires transient coordinates and does not put coordinates in durable results', () => {
    const report = runSimulation(defaultSimulationConfig('smoke'));

    expect(report.retention.transientEntriesAtSimulationEnd).toBe(25);
    expect(report.retention.transientEntriesAfterExpiryProbe).toBe(0);
    expect(report.retention.durableCoordinateFieldCount).toBe(0);
    expect(containsCoordinateFields(report)).toBe(false);
  });
});

describe('independent rule and latency oracles', () => {
  it('enforces the reversal deadline without relying on an API response', () => {
    const oracle = new RuleOracle();
    expect(oracle.startInfection(1_000)).toBe(true);
    expect(oracle.reverse(61_001)).toBe(false);
    oracle.advanceTo(61_001);
    expect(oracle.state).toBe('zombie_incubating');
  });

  it('uses nearest-rank percentiles', () => {
    expect(percentile([1, 2, 3, 4, 100], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 100], 95)).toBe(100);
  });
});

describe('real-service driver guardrails', () => {
  it('requires enough active players to exercise reversal and timer confirmation', async () => {
    await expect(
      runServiceLoad({
        ...defaultSimulationConfig('smoke'),
        activePlayers: 2,
      }),
    ).rejects.toThrow('at least three active players');
  });
});
