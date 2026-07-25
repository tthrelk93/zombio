export interface LoadScenario {
  baseUrl: string;
  players: number;
  durationMs: number;
  seed: number;
}

export interface LoadResult {
  requests: number;
  failures: number;
  p95LatencyMs: number;
}

export interface LoadHarness {
  run(scenario: LoadScenario): Promise<LoadResult>;
}
