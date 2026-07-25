import type { ClientWebSocketMessage } from '@zombio/contracts';

export type LoadProfile = 'smoke' | 'benchmark';

export type ScenarioName =
  | 'enrollment'
  | 'location'
  | 'gameplay'
  | 'reconnect'
  | 'timer'
  | 'notification'
  | 'retention';

export const SCENARIO_NAMES: readonly ScenarioName[] = [
  'enrollment',
  'location',
  'gameplay',
  'reconnect',
  'timer',
  'notification',
  'retention',
];

export interface LoadScenario {
  readonly seed: number;
  readonly virtualPlayers: number;
  readonly durationMs: number;
  readonly roundId: string;
}

export interface LoadClient {
  connect(): Promise<void>;
  send(message: ClientWebSocketMessage): Promise<void>;
  close(): Promise<void>;
}

export interface SimulationConfig {
  readonly profile: LoadProfile;
  readonly seed: number;
  readonly enrolledPlayers: number;
  readonly activePlayers: number;
  readonly durationSeconds: number;
  readonly locationBatchIntervalSeconds: 10;
  readonly locationSamplesPerBatch: 3;
  readonly p95BudgetMs: number;
}

export interface LatencySummary {
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly maximum: number;
}

export interface ScenarioReport {
  readonly operations: number;
  readonly errors: number;
  readonly latencyMs: LatencySummary;
}

export interface InvariantFailure {
  readonly code: string;
  readonly message: string;
}

export interface InvariantReport {
  readonly checks: number;
  readonly failureCount: number;
  readonly failures: readonly InvariantFailure[];
}

export interface LoadReport {
  readonly schemaVersion: 1;
  readonly status: 'passed' | 'failed';
  readonly configuration: SimulationConfig;
  readonly referenceEnvironment: {
    readonly implementation: 'deterministic-in-memory';
    readonly clock: 'simulated';
    readonly nodeVersion: string;
    readonly platform: NodeJS.Platform;
    readonly architecture: string;
  };
  readonly totals: {
    readonly operations: number;
    readonly errors: number;
    readonly invariantFailures: number;
    readonly throughputOperationsPerSecond: number;
    readonly latencyMs: LatencySummary;
    readonly p95BudgetMs: number;
    readonly p95BudgetPassed: boolean;
  };
  readonly scenarios: Readonly<Record<ScenarioName, ScenarioReport>>;
  readonly location: {
    readonly batches: number;
    readonly samples: number;
    readonly intervalSeconds: 10;
    readonly samplesPerBatch: 3;
  };
  readonly gameplay: {
    readonly infectionAttempts: number;
    readonly reversed: number;
    readonly confirmed: number;
    readonly reconnects: number;
    readonly notifications: number;
    readonly timerBoundaryTransitions: number;
  };
  readonly retention: {
    readonly rawLocationTtlMs: number;
    readonly transientEntriesAtSimulationEnd: number;
    readonly transientEntriesAfterExpiryProbe: number;
    readonly durableCoordinateFieldCount: number;
  };
  readonly invariants: InvariantReport;
}
