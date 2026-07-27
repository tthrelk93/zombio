import type { GameEvent, RoundSnapshot } from '@zombio/game-engine';

export interface InfectionAttemptView {
  readonly id: string;
  readonly roundId: string;
  readonly status: 'pending' | 'reversed' | 'confirmed' | 'canceled';
  readonly attemptedAt: string;
  readonly reversalDeadline: string;
  readonly reversedAt: string | null;
  readonly confirmedAt: string | null;
}

export type PersistedGameEvent = GameEvent & { readonly eventId: string };

export interface GameRuntimeMutation {
  readonly kind: 'applied' | 'duplicate' | 'rejected';
  readonly rejectionReason: string | null;
  readonly events: readonly PersistedGameEvent[];
  readonly state: RoundSnapshot | null;
}

export interface GameRuntimeInfectionMutation extends GameRuntimeMutation {
  readonly attempt: InfectionAttemptView | null;
}

export interface GameRuntimeStore {
  startInfection(input: {
    readonly attackerPlayerId: string;
    readonly commandId: string;
    readonly idempotencyKey: string;
    readonly minimumIntervalMs: number;
    readonly now: Date;
    readonly opaqueTokenHash: Uint8Array;
    readonly roundId: string;
  }): Promise<GameRuntimeInfectionMutation>;
  reverseInfection(input: {
    readonly attemptId: string;
    readonly commandId: string;
    readonly now: Date;
    readonly playerId: string;
  }): Promise<GameRuntimeInfectionMutation>;
}

export interface GameRuntimeEventSink {
  publish(mutation: GameRuntimeMutation): Promise<void>;
}

export interface GameTimerSink {
  schedule(deadline: {
    readonly kind: 'state-transition';
    readonly roundId: string;
    readonly dueAt: Date;
  }): Promise<void>;
}
