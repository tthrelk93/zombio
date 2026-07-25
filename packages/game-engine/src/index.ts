import type {
  InfectionStatus,
  ParticipantState,
  RoundStatus,
  ServerWebSocketMessage,
} from '@zombio/contracts';

export interface GameClock {
  now(): Date;
}

export interface ParticipantSnapshot {
  readonly id: string;
  readonly playerId: string;
  readonly state: ParticipantState;
  readonly infectedAt: Date | null;
  readonly immunityEndsAt: Date | null;
  readonly incubationEndsAt: Date | null;
  readonly revision: number;
}

export interface RoundSnapshot {
  readonly id: string;
  readonly status: RoundStatus;
  readonly participants: readonly ParticipantSnapshot[];
  readonly winnerPlayerId: string | null;
  readonly revision: number;
}

export type GameCommand =
  | { readonly type: 'round.start'; readonly roundId: string }
  | {
      readonly type: 'infection.start';
      readonly roundId: string;
      readonly attackerParticipantId: string;
      readonly targetParticipantId: string;
      readonly proximityEvidenceId: string;
      readonly idempotencyKey: string;
    }
  | {
      readonly type: 'infection.reverse';
      readonly infectionAttemptId: string;
      readonly idempotencyKey: string;
    }
  | { readonly type: 'time.advance'; readonly through: Date };

export interface InfectionResult {
  readonly infectionAttemptId: string;
  readonly status: InfectionStatus;
}

export interface GameTransition {
  readonly state: RoundSnapshot;
  readonly events: readonly ServerWebSocketMessage[];
  readonly infection: InfectionResult | null;
}

export interface GameEngine {
  apply(state: RoundSnapshot, command: GameCommand): GameTransition;
}
