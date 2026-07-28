import { assertInstant } from './rules';
import { assertRoundInvariants } from './state';
import type {
  GameEvent,
  InfectionAttemptSnapshot,
  ParticipantSnapshot,
  RoundSnapshot,
} from './types';

function replaceParticipant(
  state: RoundSnapshot,
  participantId: string,
  update: (participant: ParticipantSnapshot) => ParticipantSnapshot,
): readonly ParticipantSnapshot[] {
  let found = false;
  const participants = state.participants.map((participant) => {
    if (participant.participantId !== participantId) {
      return participant;
    }
    found = true;
    return update(participant);
  });
  if (!found) {
    throw new Error(`Event references unknown participant: ${participantId}`);
  }
  return participants;
}

function replaceInfection(
  state: RoundSnapshot,
  attemptId: string,
  update: (infection: InfectionAttemptSnapshot) => InfectionAttemptSnapshot,
): readonly InfectionAttemptSnapshot[] {
  let found = false;
  const infections = state.infections.map((infection) => {
    if (infection.id !== attemptId) {
      return infection;
    }
    found = true;
    return update(infection);
  });
  if (!found) {
    throw new Error(`Event references unknown infection attempt: ${attemptId}`);
  }
  return infections;
}

function eventMetadata(
  state: RoundSnapshot,
  event: GameEvent,
): Pick<RoundSnapshot, 'revision' | 'lastEventAt' | 'appliedCommandIds'> {
  return {
    revision: event.revision,
    lastEventAt: event.occurredAt,
    appliedCommandIds: state.appliedCommandIds.includes(event.commandId)
      ? state.appliedCommandIds
      : [...state.appliedCommandIds, event.commandId],
  };
}

export function reduceRoundEvent(state: RoundSnapshot, event: GameEvent): RoundSnapshot {
  if (event.roundId !== state.id) {
    throw new Error(`Event round ${event.roundId} does not match state round ${state.id}`);
  }
  if (event.revision !== state.revision + 1) {
    throw new Error(`Expected event revision ${state.revision + 1}, received ${event.revision}`);
  }
  assertInstant(event.occurredAt, 'Event time');
  if (state.lastEventAt !== null && event.occurredAt < state.lastEventAt) {
    throw new Error('Event time cannot move backward');
  }
  const metadata = eventMetadata(state, event);
  let next: RoundSnapshot;

  switch (event.type) {
    case 'round.started':
      if (state.status !== 'scheduled') {
        throw new Error('Only a scheduled round can start');
      }
      next = {
        ...state,
        ...metadata,
        status: 'active',
        startedAt: event.occurredAt,
        selectionSeed: event.seed,
        initialZombieParticipantId: event.initialZombieParticipantId,
        safetyEndsAt: event.safetyEndsAt,
        participants: replaceParticipant(
          state,
          event.initialZombieParticipantId,
          (participant) => ({
            ...participant,
            state: 'zombie_active',
            isInitialZombie: true,
            infectedAt: event.occurredAt,
          }),
        ),
      };
      break;
    case 'round.canceled':
      next = { ...state, ...metadata, status: 'canceled', endedAt: event.occurredAt };
      break;
    case 'infection.started': {
      if (state.infections.some(({ id }) => id === event.attemptId)) {
        throw new Error(`Duplicate infection attempt ID: ${event.attemptId}`);
      }
      const infection: InfectionAttemptSnapshot = {
        id: event.attemptId,
        attackerParticipantId: event.attackerParticipantId,
        targetParticipantId: event.targetParticipantId,
        proximityEvidenceId: event.proximityEvidenceId,
        status: 'pending',
        acceptedAt: event.occurredAt,
        acceptedSequence: event.revision,
        reversalDeadline: event.reversalDeadline,
        reversedAt: null,
        confirmedAt: null,
      };
      next = {
        ...state,
        ...metadata,
        participants: replaceParticipant(state, event.targetParticipantId, (participant) => ({
          ...participant,
          state: 'infection_pending',
          pendingInfectionAttemptId: event.attemptId,
        })),
        infections: [...state.infections, infection],
      };
      break;
    }
    case 'infection.reversed':
      next = {
        ...state,
        ...metadata,
        participants: replaceParticipant(state, event.targetParticipantId, (participant) => ({
          ...participant,
          state: 'survivor',
          immunityEndsAt: event.immunityEndsAt,
          pendingInfectionAttemptId: null,
        })),
        infections: replaceInfection(state, event.attemptId, (infection) => ({
          ...infection,
          status: 'reversed',
          reversedAt: event.occurredAt,
        })),
      };
      break;
    case 'infection.confirmed':
      next = {
        ...state,
        ...metadata,
        participants: replaceParticipant(state, event.targetParticipantId, (participant) => ({
          ...participant,
          state: 'zombie_incubating',
          infectedAt: event.occurredAt,
          immunityEndsAt: null,
          incubationEndsAt: event.incubationEndsAt,
          pendingInfectionAttemptId: null,
          conversionSequence: event.revision,
        })),
        infections: replaceInfection(state, event.attemptId, (infection) => ({
          ...infection,
          status: 'confirmed',
          confirmedAt: event.occurredAt,
        })),
      };
      break;
    case 'incubation.completed':
      next = {
        ...state,
        ...metadata,
        participants: replaceParticipant(state, event.participantId, (participant) => ({
          ...participant,
          state: 'zombie_active',
          incubationEndsAt: null,
        })),
      };
      break;
    case 'participant.forfeited':
      next = {
        ...state,
        ...metadata,
        participants: replaceParticipant(state, event.participantId, (participant) => ({
          ...participant,
          state: participant.state === 'infection_pending' ? 'survivor' : participant.state,
          pendingInfectionAttemptId: null,
          forfeitedAt: event.occurredAt,
          forfeitReason: event.reason,
        })),
        infections:
          event.canceledInfectionAttemptId === null
            ? state.infections
            : replaceInfection(state, event.canceledInfectionAttemptId, (infection) => ({
                ...infection,
                status: 'canceled',
              })),
      };
      break;
    case 'round.final_stand_started':
      next = {
        ...state,
        ...metadata,
        finalStandStartedAt: event.occurredAt,
        finalStandEndsAt: event.endsAt,
        finalStandSurvivorParticipantId: event.survivorParticipantId,
        finalStandSurvivorPlayerId: event.survivorPlayerId,
      };
      break;
    case 'round.concluded':
      next = {
        ...state,
        ...metadata,
        status: 'completed',
        endedAt: event.occurredAt,
        outcome: event.outcome,
        winnerParticipantId: event.winnerParticipantId,
        winnerPlayerId: event.winnerPlayerId,
        winningSide: event.winningSide,
        conclusionReason: event.reason,
      };
      break;
    case 'command.rejected':
    case 'time.advanced':
      next = { ...state, ...metadata };
      break;
  }

  assertRoundInvariants(next);
  return next;
}
