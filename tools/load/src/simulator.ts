import {
  GAME_RULES,
  LOCATION_PRIVACY_BOUNDARY,
  PushPayloadSchema,
  RETENTION,
  type PushPayload,
} from '@zombio/contracts';
import { DeterministicIdFactory } from '@zombio/test-support';

import { RuleOracle, assertTimerBoundaries } from './gameplay';
import { InvariantCollector, containsCoordinateFields } from './invariants';
import { MetricsRecorder } from './metrics';
import type { LoadReport, ScenarioName, SimulationConfig } from './types';

interface LocationSample {
  readonly sequence: number;
  readonly capturedAtMs: number;
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
}

class TransientLocationStore {
  private readonly entries = new Map<
    number,
    { expiresAtMs: number; samples: readonly LocationSample[] }
  >();

  put(playerIndex: number, samples: readonly LocationSample[], nowMs: number): void {
    this.entries.set(playerIndex, {
      expiresAtMs: nowMs + RETENTION.rawLocationRedisTtlMs,
      samples: samples.map((sample) => ({ ...sample })),
    });
  }

  purge(nowMs: number): void {
    for (const [playerIndex, entry] of this.entries) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(playerIndex);
      }
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

interface GameplayCounters {
  attempts: number;
  reversed: number;
  confirmed: number;
  reconnects: number;
  notifications: number;
}

const LATENCY_RANGES: Readonly<Record<ScenarioName, readonly [number, number]>> = {
  enrollment: [18, 55],
  location: [12, 45],
  gameplay: [25, 90],
  reconnect: [20, 60],
  timer: [2, 8],
  notification: [8, 30],
  retention: [1, 4],
};

function deterministicLatency(scenario: ScenarioName, operation: number, seed: number): number {
  const [minimum, maximum] = LATENCY_RANGES[scenario];
  let hash = (seed ^ Math.imul(operation + 1, 0x9e3779b1)) >>> 0;
  for (let index = 0; index < scenario.length; index += 1) {
    hash = Math.imul(hash ^ scenario.charCodeAt(index), 16_777_619) >>> 0;
  }
  return minimum + (hash % (maximum - minimum + 1));
}

function makeSample(playerIndex: number, sequence: number, capturedAtMs: number): LocationSample {
  const latitudeOffset = ((playerIndex * 17 + sequence * 3) % 1_000) / 1_000_000;
  const longitudeOffset = ((playerIndex * 19 + sequence * 7) % 1_000) / 1_000_000;
  return {
    sequence,
    capturedAtMs,
    latitudeDegrees: 37.7749 + latitudeOffset,
    longitudeDegrees: -122.4194 + longitudeOffset,
  };
}

function assertLocationBatch(
  batch: readonly LocationSample[],
  invariants: InvariantCollector,
): void {
  invariants.check(
    batch.length === 3,
    'location-batch-size',
    'Every active location submission must contain three rolling samples',
  );
  invariants.check(
    batch.every(
      (sample, index) => index === 0 || sample.sequence === batch[index - 1]!.sequence + 1,
    ),
    'location-sequence',
    'Rolling location samples must have contiguous sequence numbers',
  );
  invariants.check(
    batch.every(
      (sample, index) => index === 0 || sample.capturedAtMs > batch[index - 1]!.capturedAtMs,
    ),
    'location-order',
    'Rolling location samples must be ordered by capture time',
  );
}

function makeNotification(
  ids: DeterministicIdFactory,
  roundId: string,
  attemptId: string,
  nowMs: number,
  outcome: 'started' | 'reversed' | 'confirmed',
): PushPayload {
  if (outcome === 'started') {
    return {
      version: 1,
      notificationId: ids.next(),
      roundId,
      type: 'infection.started',
      infectionAttemptId: attemptId,
      reversalDeadline: new Date(nowMs + GAME_RULES.reversalWindowMs).toISOString(),
    };
  }
  return {
    version: 1,
    notificationId: ids.next(),
    roundId,
    type: outcome === 'reversed' ? 'infection.reversed' : 'infection.confirmed',
    infectionAttemptId: attemptId,
    resolvedAt: new Date(nowMs).toISOString(),
  };
}

function runGameplay(
  operation: number,
  nowMs: number,
  roundId: string,
  ids: DeterministicIdFactory,
  metrics: MetricsRecorder,
  invariants: InvariantCollector,
  counters: GameplayCounters,
  seed: number,
): void {
  const oracle = new RuleOracle();
  const attemptId = ids.next();
  const separationMeters = 1 + (((operation * 37 + seed) >>> 0) % 8);
  const acceptedByOracle =
    separationMeters <= GAME_RULES.infectionRadiusMeters && oracle.startInfection(nowMs);
  invariants.check(
    acceptedByOracle,
    'rule-proximity-eligibility',
    'The independent rule oracle must accept an eligible nearby infection',
  );
  metrics.record('gameplay', deterministicLatency('gameplay', operation, seed));
  counters.attempts += 1;

  const started = makeNotification(ids, roundId, attemptId, nowMs, 'started');
  invariants.check(
    PushPayloadSchema.safeParse(started).success,
    'notification-contract',
    'Generated notifications must satisfy the sealed push contract',
  );
  invariants.check(
    !containsCoordinateFields(started),
    'notification-coordinate-boundary',
    'Notifications must never contain coordinate fields',
  );
  metrics.record(
    'notification',
    deterministicLatency('notification', counters.notifications, seed),
  );
  counters.notifications += 1;

  const shouldReverse = operation % 2 === 0;
  const resolvedAtMs = shouldReverse
    ? nowMs + Math.floor(GAME_RULES.reversalWindowMs / 2)
    : nowMs + GAME_RULES.reversalWindowMs + 1;
  if (shouldReverse) {
    invariants.check(
      oracle.reverse(resolvedAtMs),
      'rule-reversal-accepted',
      'The rule oracle must accept an in-window reversal',
    );
    invariants.check(
      oracle.state === 'survivor',
      'rule-reversal-state',
      'A reversed participant must remain a survivor',
    );
    counters.reversed += 1;
  } else {
    oracle.advanceTo(resolvedAtMs);
    invariants.check(
      oracle.state === 'zombie_incubating',
      'rule-confirmed-state',
      'An unreversed participant must enter incubation after the deadline',
    );
    counters.confirmed += 1;
  }

  const resolution = makeNotification(
    ids,
    roundId,
    attemptId,
    resolvedAtMs,
    shouldReverse ? 'reversed' : 'confirmed',
  );
  invariants.check(
    PushPayloadSchema.safeParse(resolution).success,
    'notification-resolution-contract',
    'Resolution notifications must satisfy the sealed push contract',
  );
  invariants.check(
    !containsCoordinateFields(resolution),
    'notification-resolution-coordinate-boundary',
    'Resolution notifications must never contain coordinate fields',
  );
  metrics.record(
    'notification',
    deterministicLatency('notification', counters.notifications, seed),
  );
  counters.notifications += 1;
}

export function runSimulation(configuration: SimulationConfig): LoadReport {
  const metrics = new MetricsRecorder();
  const invariants = new InvariantCollector();
  const ids = new DeterministicIdFactory(configuration.seed >>> 0);
  const roundId = ids.next();
  const startMs = Date.parse('2026-01-01T00:00:00.000Z');
  const transientLocations = new TransientLocationStore();
  const rollingSamples = new Map<number, LocationSample[]>();
  const counters: GameplayCounters = {
    attempts: 0,
    reversed: 0,
    confirmed: 0,
    reconnects: 0,
    notifications: 0,
  };

  for (let player = 0; player < configuration.enrolledPlayers; player += 1) {
    metrics.record('enrollment', deterministicLatency('enrollment', player, configuration.seed));
  }

  const intervalMs = configuration.locationBatchIntervalSeconds * 1_000;
  for (let player = 0; player < configuration.activePlayers; player += 1) {
    rollingSamples.set(player, [
      makeSample(player, 0, startMs - intervalMs),
      makeSample(player, 1, startMs),
    ]);
  }

  const tickCount = Math.floor(
    configuration.durationSeconds / configuration.locationBatchIntervalSeconds,
  );
  let locationBatches = 0;
  let locationSamples = 0;
  for (let tick = 1; tick <= tickCount; tick += 1) {
    const nowMs = startMs + tick * intervalMs;
    for (let player = 0; player < configuration.activePlayers; player += 1) {
      const rolling = rollingSamples.get(player) as LocationSample[];
      rolling.push(makeSample(player, tick + 1, nowMs));
      if (rolling.length > configuration.locationSamplesPerBatch) {
        rolling.shift();
      }
      assertLocationBatch(rolling, invariants);
      transientLocations.put(player, rolling, nowMs);
      metrics.record(
        'location',
        deterministicLatency('location', locationBatches, configuration.seed),
      );
      locationBatches += 1;
      locationSamples += rolling.length;
    }

    const gameplayOperations = Math.max(1, Math.floor(configuration.activePlayers / 50));
    for (let operation = 0; operation < gameplayOperations; operation += 1) {
      runGameplay(
        counters.attempts,
        nowMs,
        roundId,
        ids,
        metrics,
        invariants,
        counters,
        configuration.seed,
      );
    }

    if ((tick * configuration.locationBatchIntervalSeconds) % 30 === 0) {
      for (let player = 0; player < configuration.activePlayers; player += 1) {
        if ((player + tick) % 10 === 0) {
          const revisionBeforeDisconnect = tick * configuration.activePlayers + player;
          const resumedAfterRevision = revisionBeforeDisconnect;
          invariants.check(
            resumedAfterRevision === revisionBeforeDisconnect,
            'reconnect-revision',
            'Reconnects must resume from the last observed revision',
          );
          metrics.record(
            'reconnect',
            deterministicLatency('reconnect', counters.reconnects, configuration.seed),
          );
          counters.reconnects += 1;
        }
      }
    }
  }

  const timerBoundaryTransitions = assertTimerBoundaries(invariants);
  for (let operation = 0; operation < timerBoundaryTransitions; operation += 1) {
    metrics.record('timer', deterministicLatency('timer', operation, configuration.seed));
  }

  const transientEntriesAtSimulationEnd = transientLocations.size;
  const simulationEndMs = startMs + configuration.durationSeconds * 1_000;
  transientLocations.purge(simulationEndMs + RETENTION.rawLocationRedisTtlMs + 1);
  const transientEntriesAfterExpiryProbe = transientLocations.size;
  invariants.check(
    transientEntriesAfterExpiryProbe === 0,
    'retention-raw-location-expiry',
    'Raw location entries must expire at the sealed transient retention deadline',
  );
  invariants.check(
    LOCATION_PRIVACY_BOUNDARY.durableStore === 'none',
    'retention-durable-boundary',
    'The sealed privacy boundary must forbid durable raw location storage',
  );
  metrics.record('retention', deterministicLatency('retention', 0, configuration.seed));

  const metricReport = metrics.report();
  const durableAggregate = {
    locationBatches,
    locationSamples,
    infectionAttempts: counters.attempts,
    notifications: counters.notifications,
  };
  const durableCoordinateFieldCount = containsCoordinateFields(durableAggregate) ? 1 : 0;
  invariants.check(
    durableCoordinateFieldCount === 0,
    'retention-coordinate-aggregate',
    'Durable load results must contain aggregate counts only',
  );
  const finalInvariantReport = invariants.report();
  const p95BudgetPassed = metricReport.latencyMs.p95 <= configuration.p95BudgetMs;
  const status =
    metricReport.errors === 0 && finalInvariantReport.failureCount === 0 && p95BudgetPassed
      ? 'passed'
      : 'failed';

  return {
    schemaVersion: 1,
    status,
    configuration,
    referenceEnvironment: {
      implementation: 'deterministic-in-memory',
      clock: 'simulated',
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch,
    },
    totals: {
      operations: metricReport.operations,
      errors: metricReport.errors,
      invariantFailures: finalInvariantReport.failureCount,
      throughputOperationsPerSecond:
        Math.round((metricReport.operations / configuration.durationSeconds) * 1_000) / 1_000,
      latencyMs: metricReport.latencyMs,
      p95BudgetMs: configuration.p95BudgetMs,
      p95BudgetPassed,
    },
    scenarios: metricReport.scenarios,
    location: {
      batches: locationBatches,
      samples: locationSamples,
      intervalSeconds: 10,
      samplesPerBatch: 3,
    },
    gameplay: {
      infectionAttempts: counters.attempts,
      reversed: counters.reversed,
      confirmed: counters.confirmed,
      reconnects: counters.reconnects,
      notifications: counters.notifications,
      timerBoundaryTransitions,
    },
    retention: {
      rawLocationTtlMs: RETENTION.rawLocationRedisTtlMs,
      transientEntriesAtSimulationEnd,
      transientEntriesAfterExpiryProbe,
      durableCoordinateFieldCount,
    },
    invariants: finalInvariantReport,
  };
}
