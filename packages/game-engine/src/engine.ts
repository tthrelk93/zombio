import { GAME_RULES } from '@zombio/contracts';

import { reduceRoundEvent } from './reducer';
import {
  activeSurvivorCount,
  assertIdentifier,
  assertInstant,
  assertSeed,
  selectInitialZombie,
} from './rules';
import { assertRoundInvariants } from './state';
import {
  INITIAL_ZOMBIE_ALGORITHM,
  type CommandRejectionReason,
  type GameCommand,
  type GameEngine,
  type GameEvent,
  type GameTransition,
  type InfectionAttemptSnapshot,
  type ParticipantSnapshot,
  type RoundSnapshot,
} from './types';

type EventWithoutEnvelope = GameEvent extends infer Event
  ? Event extends GameEvent
    ? Omit<Event, 'roundId' | 'commandId' | 'revision'>
    : never
  : never;

interface EventAccumulator {
  state: RoundSnapshot;
  events: GameEvent[];
}

function participantById(state: RoundSnapshot, participantId: string): ParticipantSnapshot | null {
  return (
    state.participants.find((participant) => participant.participantId === participantId) ?? null
  );
}

function infectionById(state: RoundSnapshot, attemptId: string): InfectionAttemptSnapshot | null {
  return state.infections.find((infection) => infection.id === attemptId) ?? null;
}

function appendEvent(
  accumulator: EventAccumulator,
  commandId: string,
  event: EventWithoutEnvelope,
): void {
  const completeEvent = {
    ...event,
    roundId: accumulator.state.id,
    commandId,
    revision: accumulator.state.revision + 1,
  } as GameEvent;
  accumulator.state = reduceRoundEvent(accumulator.state, completeEvent);
  accumulator.events.push(completeEvent);
}

function activeSurvivors(state: RoundSnapshot): readonly ParticipantSnapshot[] {
  return state.participants.filter(
    (participant) =>
      participant.forfeitedAt === null &&
      (participant.state === 'survivor' || participant.state === 'infection_pending'),
  );
}

function appendFinalStandIfNeeded(
  accumulator: EventAccumulator,
  commandId: string,
  at: number,
): void {
  if (accumulator.state.status !== 'active' || accumulator.state.finalStandStartedAt !== null) {
    return;
  }
  const survivors = activeSurvivors(accumulator.state);
  const survivor = survivors[0];
  if (survivors.length !== 1 || survivor === undefined || accumulator.state.safetyEndsAt === null) {
    return;
  }
  appendEvent(accumulator, commandId, {
    type: 'round.final_stand_started',
    occurredAt: at,
    survivorParticipantId: survivor.participantId,
    survivorPlayerId: survivor.playerId,
    endsAt: at + GAME_RULES.finalStandDurationMs,
    safetyEndsAt: accumulator.state.safetyEndsAt,
  });
}

function appendZombieConclusionIfNeeded(
  accumulator: EventAccumulator,
  commandId: string,
  at: number,
): void {
  if (accumulator.state.status !== 'active' || activeSurvivorCount(accumulator.state) !== 0) {
    return;
  }
  appendEvent(accumulator, commandId, {
    type: 'round.concluded',
    occurredAt: at,
    outcome: 'no-winner',
    winnerParticipantId: null,
    winnerPlayerId: null,
    winningSide: 'zombies',
    reason: 'final_stand',
  });
}

function appendHumanConclusionIfReady(
  accumulator: EventAccumulator,
  commandId: string,
  at: number,
): void {
  const state = accumulator.state;
  if (
    state.status !== 'active' ||
    state.finalStandEndsAt === null ||
    state.finalStandEndsAt > at ||
    state.finalStandSurvivorParticipantId === null
  ) {
    return;
  }
  const survivor = participantById(state, state.finalStandSurvivorParticipantId);
  if (
    survivor === null ||
    survivor.forfeitedAt !== null ||
    survivor.state !== 'survivor' ||
    survivor.pendingInfectionAttemptId !== null
  ) {
    return;
  }
  appendEvent(accumulator, commandId, {
    type: 'round.concluded',
    occurredAt: at,
    outcome: 'winner',
    winnerParticipantId: survivor.participantId,
    winnerPlayerId: survivor.playerId,
    winningSide: 'humans',
    reason: 'final_stand',
  });
}

type DueTransition =
  | {
      readonly kind: 'safety';
      readonly dueAt: number;
      readonly stableSequence: number;
      readonly stableId: string;
    }
  | {
      readonly kind: 'final-stand';
      readonly dueAt: number;
      readonly stableSequence: number;
      readonly stableId: string;
    }
  | {
      readonly kind: 'infection';
      readonly dueAt: number;
      readonly stableSequence: number;
      readonly stableId: string;
      readonly infection: InfectionAttemptSnapshot;
    }
  | {
      readonly kind: 'incubation';
      readonly dueAt: number;
      readonly stableSequence: number;
      readonly stableId: string;
      readonly participant: ParticipantSnapshot;
    };

function nextDueTransition(state: RoundSnapshot, through: number): DueTransition | null {
  const due: DueTransition[] = [];
  if (state.safetyEndsAt !== null && state.safetyEndsAt <= through) {
    due.push({
      kind: 'safety',
      dueAt: state.safetyEndsAt,
      stableSequence: 0,
      stableId: state.id,
    });
  }
  for (const infection of state.infections) {
    if (infection.status === 'pending' && infection.reversalDeadline <= through) {
      due.push({
        kind: 'infection',
        dueAt: infection.reversalDeadline,
        stableSequence: infection.acceptedSequence,
        stableId: infection.id,
        infection,
      });
    }
  }
  for (const participant of state.participants) {
    if (
      participant.state === 'zombie_incubating' &&
      participant.incubationEndsAt !== null &&
      participant.incubationEndsAt <= through
    ) {
      due.push({
        kind: 'incubation',
        dueAt: participant.incubationEndsAt,
        stableSequence: participant.conversionSequence ?? Number.MAX_SAFE_INTEGER,
        stableId: participant.participantId,
        participant,
      });
    }
  }
  if (state.finalStandEndsAt !== null && state.finalStandSurvivorParticipantId !== null) {
    const survivor = participantById(state, state.finalStandSurvivorParticipantId);
    const pending =
      survivor?.pendingInfectionAttemptId === null ||
      survivor?.pendingInfectionAttemptId === undefined
        ? null
        : infectionById(state, survivor.pendingInfectionAttemptId);
    const dueAt = Math.max(
      state.finalStandEndsAt,
      pending?.status === 'pending' ? pending.reversalDeadline : state.finalStandEndsAt,
    );
    if (dueAt <= through) {
      due.push({
        kind: 'final-stand',
        dueAt,
        stableSequence: Number.MAX_SAFE_INTEGER,
        stableId: state.finalStandSurvivorParticipantId,
      });
    }
  }
  const priority: Readonly<Record<DueTransition['kind'], number>> = {
    safety: 0,
    infection: 1,
    incubation: 2,
    'final-stand': 3,
  };
  due.sort(
    (left, right) =>
      left.dueAt - right.dueAt ||
      priority[left.kind] - priority[right.kind] ||
      left.stableSequence - right.stableSequence ||
      left.stableId.localeCompare(right.stableId),
  );
  return due[0] ?? null;
}

function settleDueTransitions(
  accumulator: EventAccumulator,
  commandId: string,
  through: number,
): void {
  while (accumulator.state.status === 'active') {
    const due = nextDueTransition(accumulator.state, through);
    if (due === null) {
      return;
    }
    if (due.kind === 'safety') {
      appendEvent(accumulator, commandId, {
        type: 'round.concluded',
        occurredAt: due.dueAt,
        outcome: 'no-winner',
        winnerParticipantId: null,
        winnerPlayerId: null,
        winningSide: null,
        reason: 'safety_cutoff',
      });
      continue;
    }
    if (due.kind === 'infection') {
      const target = participantById(accumulator.state, due.infection.targetParticipantId);
      if (
        target === null ||
        target.forfeitedAt !== null ||
        target.state !== 'infection_pending' ||
        target.pendingInfectionAttemptId !== due.infection.id
      ) {
        throw new Error(`Pending infection ${due.infection.id} has inconsistent target state`);
      }
      appendEvent(accumulator, commandId, {
        type: 'infection.confirmed',
        occurredAt: due.dueAt,
        attemptId: due.infection.id,
        targetParticipantId: target.participantId,
        incubationEndsAt: due.dueAt + GAME_RULES.incubationDurationMs,
      });
      appendFinalStandIfNeeded(accumulator, commandId, due.dueAt);
      appendZombieConclusionIfNeeded(accumulator, commandId, due.dueAt);
      continue;
    }
    if (due.kind === 'final-stand') {
      appendHumanConclusionIfReady(accumulator, commandId, due.dueAt);
      if (accumulator.state.status === 'active') {
        throw new Error('Final-stand deadline is due but its survivor is unresolved');
      }
      continue;
    }
    appendEvent(accumulator, commandId, {
      type: 'incubation.completed',
      occurredAt: due.dueAt,
      participantId: due.participant.participantId,
    });
  }
}

function reject(
  accumulator: EventAccumulator,
  command: GameCommand,
  reason: CommandRejectionReason,
): GameTransition {
  appendEvent(accumulator, command.commandId, {
    type: 'command.rejected',
    occurredAt: command.at,
    commandType: command.type,
    reason,
  });
  return {
    state: accumulator.state,
    events: accumulator.events,
    commandStatus: 'rejected',
    rejectionReason: reason,
  };
}

function applied(accumulator: EventAccumulator): GameTransition {
  return {
    state: accumulator.state,
    events: accumulator.events,
    commandStatus: 'applied',
    rejectionReason: null,
  };
}

function validateCommand(state: RoundSnapshot, command: GameCommand): void {
  assertIdentifier(command.commandId, 'Command ID');
  assertInstant(command.at, 'Command time');
  if (state.lastEventAt !== null && command.at < state.lastEventAt) {
    throw new RangeError('Authoritative command time cannot move backward');
  }
  switch (command.type) {
    case 'round.start':
      assertSeed(command.seed);
      break;
    case 'infection.start':
      assertIdentifier(command.attemptId, 'Infection attempt ID');
      assertIdentifier(command.attackerParticipantId, 'Attacker participant ID');
      assertIdentifier(command.targetParticipantId, 'Target participant ID');
      assertIdentifier(command.proximityEvidenceId, 'Proximity evidence ID');
      break;
    case 'infection.reverse':
      assertIdentifier(command.infectionAttemptId, 'Infection attempt ID');
      break;
    case 'participant.forfeit':
      assertIdentifier(command.participantId, 'Participant ID');
      break;
    case 'time.advance':
      break;
  }
}

export function applyGameCommand(state: RoundSnapshot, command: GameCommand): GameTransition {
  assertRoundInvariants(state);
  validateCommand(state, command);
  if (state.appliedCommandIds.includes(command.commandId)) {
    return {
      state,
      events: [],
      commandStatus: 'duplicate',
      rejectionReason: null,
    };
  }

  const accumulator: EventAccumulator = { state, events: [] };
  if (state.status === 'active') {
    settleDueTransitions(accumulator, command.commandId, command.at);
  }

  switch (command.type) {
    case 'round.start': {
      if (accumulator.state.status !== 'scheduled') {
        return reject(accumulator, command, 'round_not_scheduled');
      }
      if (accumulator.state.participants.length < GAME_RULES.minimumEligibleParticipants) {
        appendEvent(accumulator, command.commandId, {
          type: 'round.canceled',
          occurredAt: command.at,
          reason: 'not_enough_participants',
        });
        return applied(accumulator);
      }
      const safetyEndsAt =
        accumulator.state.safetyEndsAt ?? command.at + GAME_RULES.maximumRoundDurationMs;
      if (
        safetyEndsAt <= command.at ||
        safetyEndsAt > command.at + GAME_RULES.maximumRoundDurationMs
      ) {
        throw new RangeError(
          'Safety deadline must be after start and no more than eight hours out',
        );
      }
      const initialZombieParticipantId = selectInitialZombie(
        accumulator.state.participants,
        command.seed,
      );
      appendEvent(accumulator, command.commandId, {
        type: 'round.started',
        occurredAt: command.at,
        seed: command.seed,
        algorithm: INITIAL_ZOMBIE_ALGORITHM,
        initialZombieParticipantId,
        safetyEndsAt,
      });
      return applied(accumulator);
    }
    case 'infection.start': {
      if (accumulator.state.status !== 'active') {
        return reject(accumulator, command, 'round_not_active');
      }
      const attacker = participantById(accumulator.state, command.attackerParticipantId);
      const target = participantById(accumulator.state, command.targetParticipantId);
      if (attacker === null || target === null) {
        return reject(accumulator, command, 'participant_not_found');
      }
      if (attacker.participantId === target.participantId) {
        return reject(accumulator, command, 'same_participant');
      }
      if (attacker.forfeitedAt !== null || attacker.state !== 'zombie_active') {
        return reject(accumulator, command, 'attacker_not_eligible');
      }
      if (target.state === 'infection_pending') {
        return reject(accumulator, command, 'infection_already_pending');
      }
      if (target.forfeitedAt !== null || target.state !== 'survivor') {
        return reject(accumulator, command, 'target_not_eligible');
      }
      if (target.immunityEndsAt !== null && command.at < target.immunityEndsAt) {
        return reject(accumulator, command, 'target_immune');
      }
      if (infectionById(accumulator.state, command.attemptId) !== null) {
        return reject(accumulator, command, 'infection_already_resolved');
      }
      appendEvent(accumulator, command.commandId, {
        type: 'infection.started',
        occurredAt: command.at,
        attemptId: command.attemptId,
        attackerParticipantId: attacker.participantId,
        targetParticipantId: target.participantId,
        proximityEvidenceId: command.proximityEvidenceId,
        reversalDeadline: command.at + GAME_RULES.reversalWindowMs,
      });
      return applied(accumulator);
    }
    case 'infection.reverse': {
      if (accumulator.state.status !== 'active') {
        return reject(accumulator, command, 'round_not_active');
      }
      const infection = infectionById(accumulator.state, command.infectionAttemptId);
      if (infection === null) {
        return reject(accumulator, command, 'infection_not_found');
      }
      if (infection.status !== 'pending') {
        return reject(accumulator, command, 'infection_already_resolved');
      }
      if (command.at >= infection.reversalDeadline) {
        return reject(accumulator, command, 'reversal_window_closed');
      }
      appendEvent(accumulator, command.commandId, {
        type: 'infection.reversed',
        occurredAt: command.at,
        attemptId: infection.id,
        targetParticipantId: infection.targetParticipantId,
        immunityEndsAt: command.at + GAME_RULES.immunityDurationMs,
      });
      appendHumanConclusionIfReady(accumulator, command.commandId, command.at);
      return applied(accumulator);
    }
    case 'participant.forfeit': {
      if (accumulator.state.status !== 'active') {
        return reject(accumulator, command, 'round_not_active');
      }
      const participant = participantById(accumulator.state, command.participantId);
      if (participant === null) {
        return reject(accumulator, command, 'participant_not_found');
      }
      if (participant.forfeitedAt !== null) {
        return reject(accumulator, command, 'participant_already_forfeited');
      }
      appendEvent(accumulator, command.commandId, {
        type: 'participant.forfeited',
        occurredAt: command.at,
        participantId: participant.participantId,
        reason: command.reason,
        canceledInfectionAttemptId: participant.pendingInfectionAttemptId,
      });
      appendFinalStandIfNeeded(accumulator, command.commandId, command.at);
      appendZombieConclusionIfNeeded(accumulator, command.commandId, command.at);
      return applied(accumulator);
    }
    case 'time.advance':
      if (accumulator.state.status !== 'active') {
        return accumulator.events.length > 0
          ? applied(accumulator)
          : reject(accumulator, command, 'round_not_active');
      }
      appendEvent(accumulator, command.commandId, {
        type: 'time.advanced',
        occurredAt: command.at,
      });
      return applied(accumulator);
  }
}

export class DeterministicGameEngine implements GameEngine {
  apply(state: RoundSnapshot, command: GameCommand): GameTransition {
    return applyGameCommand(state, command);
  }
}
