import type {
  InfectionStatus,
  ParticipantState,
  RoundStatus,
  WinningSide,
} from '@zombio/contracts';

export const GAME_RULE_VERSION = 'milestone-1-v1' as const;
export const INITIAL_ZOMBIE_ALGORITHM = 'mulberry32-stable-player-v1' as const;

export type RoundOutcome = 'winner' | 'no-winner' | null;
export type RoundConclusionReason = 'final_stand' | 'safety_cutoff';

export type CommandRejectionReason =
  | 'round_not_scheduled'
  | 'round_not_active'
  | 'participant_not_found'
  | 'same_participant'
  | 'attacker_not_eligible'
  | 'target_not_eligible'
  | 'target_immune'
  | 'infection_already_pending'
  | 'infection_not_found'
  | 'infection_already_resolved'
  | 'reversal_window_closed'
  | 'participant_already_forfeited';

export type ForfeitReason =
  'location_timeout' | 'safety_block' | 'account_deletion' | 'admin' | 'voluntary' | 'other';

export interface ParticipantSeed {
  readonly participantId: string;
  readonly playerId: string;
}

export interface ParticipantSnapshot extends ParticipantSeed {
  readonly state: ParticipantState;
  readonly isInitialZombie: boolean;
  readonly infectedAt: number | null;
  readonly immunityEndsAt: number | null;
  readonly incubationEndsAt: number | null;
  readonly pendingInfectionAttemptId: string | null;
  readonly conversionSequence: number | null;
  readonly forfeitedAt: number | null;
  readonly forfeitReason: ForfeitReason | null;
}

export interface InfectionAttemptSnapshot {
  readonly id: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly proximityEvidenceId: string;
  readonly status: InfectionStatus;
  readonly acceptedAt: number;
  readonly acceptedSequence: number;
  readonly reversalDeadline: number;
  readonly reversedAt: number | null;
  readonly confirmedAt: number | null;
}

export interface RoundSnapshot {
  readonly id: string;
  readonly ruleVersion: typeof GAME_RULE_VERSION;
  readonly status: RoundStatus;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly selectionSeed: number | null;
  readonly initialZombieParticipantId: string | null;
  readonly safetyEndsAt: number | null;
  readonly finalStandStartedAt: number | null;
  readonly finalStandEndsAt: number | null;
  readonly finalStandSurvivorParticipantId: string | null;
  readonly finalStandSurvivorPlayerId: string | null;
  readonly participants: readonly ParticipantSnapshot[];
  readonly infections: readonly InfectionAttemptSnapshot[];
  readonly winnerParticipantId: string | null;
  readonly winnerPlayerId: string | null;
  readonly winningSide: WinningSide | null;
  readonly conclusionReason: RoundConclusionReason | null;
  readonly outcome: RoundOutcome;
  readonly revision: number;
  readonly lastEventAt: number | null;
  readonly appliedCommandIds: readonly string[];
}

interface CommandEnvelope {
  readonly commandId: string;
  readonly at: number;
}

export interface StartRoundCommand extends CommandEnvelope {
  readonly type: 'round.start';
  readonly seed: number;
}

export interface StartInfectionCommand extends CommandEnvelope {
  readonly type: 'infection.start';
  readonly attemptId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly proximityEvidenceId: string;
}

export interface ReverseInfectionCommand extends CommandEnvelope {
  readonly type: 'infection.reverse';
  readonly infectionAttemptId: string;
}

export interface AdvanceTimeCommand extends CommandEnvelope {
  readonly type: 'time.advance';
}

export interface ForfeitParticipantCommand extends CommandEnvelope {
  readonly type: 'participant.forfeit';
  readonly participantId: string;
  readonly reason: ForfeitReason;
}

export type GameCommand =
  | StartRoundCommand
  | StartInfectionCommand
  | ReverseInfectionCommand
  | AdvanceTimeCommand
  | ForfeitParticipantCommand;

interface EventEnvelope {
  readonly roundId: string;
  readonly commandId: string;
  readonly revision: number;
  readonly occurredAt: number;
}

export interface RoundStartedEvent extends EventEnvelope {
  readonly type: 'round.started';
  readonly seed: number;
  readonly algorithm: typeof INITIAL_ZOMBIE_ALGORITHM;
  readonly initialZombieParticipantId: string;
  readonly safetyEndsAt: number;
}

export interface RoundCanceledEvent extends EventEnvelope {
  readonly type: 'round.canceled';
  readonly reason: 'not_enough_participants';
}

export interface InfectionStartedEvent extends EventEnvelope {
  readonly type: 'infection.started';
  readonly attemptId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly proximityEvidenceId: string;
  readonly reversalDeadline: number;
}

export interface InfectionReversedEvent extends EventEnvelope {
  readonly type: 'infection.reversed';
  readonly attemptId: string;
  readonly targetParticipantId: string;
  readonly immunityEndsAt: number;
}

export interface InfectionConfirmedEvent extends EventEnvelope {
  readonly type: 'infection.confirmed';
  readonly attemptId: string;
  readonly targetParticipantId: string;
  readonly incubationEndsAt: number;
}

export interface IncubationCompletedEvent extends EventEnvelope {
  readonly type: 'incubation.completed';
  readonly participantId: string;
}

export interface ParticipantForfeitedEvent extends EventEnvelope {
  readonly type: 'participant.forfeited';
  readonly participantId: string;
  readonly reason: ForfeitReason;
  readonly canceledInfectionAttemptId: string | null;
}

export interface RoundFinalStandStartedEvent extends EventEnvelope {
  readonly type: 'round.final_stand_started';
  readonly survivorParticipantId: string;
  readonly survivorPlayerId: string;
  readonly endsAt: number;
  readonly safetyEndsAt: number;
}

export interface RoundConcludedEvent extends EventEnvelope {
  readonly type: 'round.concluded';
  readonly outcome: Exclude<RoundOutcome, null>;
  readonly winnerParticipantId: string | null;
  readonly winnerPlayerId: string | null;
  readonly winningSide: WinningSide | null;
  readonly reason: RoundConclusionReason;
}

export interface CommandRejectedEvent extends EventEnvelope {
  readonly type: 'command.rejected';
  readonly commandType: GameCommand['type'];
  readonly reason: CommandRejectionReason;
}

export interface TimeAdvancedEvent extends EventEnvelope {
  readonly type: 'time.advanced';
}

export type GameEvent =
  | RoundStartedEvent
  | RoundCanceledEvent
  | InfectionStartedEvent
  | InfectionReversedEvent
  | InfectionConfirmedEvent
  | IncubationCompletedEvent
  | ParticipantForfeitedEvent
  | RoundFinalStandStartedEvent
  | RoundConcludedEvent
  | CommandRejectedEvent
  | TimeAdvancedEvent;

export interface GameTransition {
  readonly state: RoundSnapshot;
  readonly events: readonly GameEvent[];
  readonly commandStatus: 'applied' | 'duplicate' | 'rejected';
  readonly rejectionReason: CommandRejectionReason | null;
}

export interface GameEngine {
  apply(state: RoundSnapshot, command: GameCommand): GameTransition;
}
