import type { ClientWebSocketMessage } from '@zombio/contracts';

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

// The executable large-round scenario belongs to the load-harness implementation node.
