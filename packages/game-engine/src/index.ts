import type {
  CommandId,
  Infection,
  InfectionId,
  Participant,
  ParticipantId,
  ProximityGrantId,
  RoundId,
  RoundSummary,
} from '@zombio/contracts';

export type GameCommand =
  | {
      type: 'round.start';
      commandId: CommandId;
      roundId: RoundId;
      occurredAt: string;
    }
  | {
      type: 'infection.begin';
      commandId: CommandId;
      roundId: RoundId;
      actorParticipantId: ParticipantId;
      targetParticipantId: ParticipantId;
      proximityGrantId: ProximityGrantId;
      occurredAt: string;
    }
  | {
      type: 'infection.reverse';
      commandId: CommandId;
      infectionId: InfectionId;
      participantId: ParticipantId;
      occurredAt: string;
    }
  | {
      type: 'clock.advance';
      commandId: CommandId;
      roundId: RoundId;
      occurredAt: string;
    };

export interface GameState {
  round: RoundSummary;
  participants: readonly Participant[];
  infections: readonly Infection[];
  version: number;
}

export interface GameTransition {
  state: GameState;
  events: readonly GameEvent[];
}

export interface GameEvent {
  type: string;
  aggregateId: string;
  occurredAt: string;
  data: Readonly<Record<string, unknown>>;
}

export interface GameEngine {
  transition(state: GameState, command: GameCommand): GameTransition;
}
