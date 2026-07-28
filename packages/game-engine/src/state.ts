import type { ParticipantState } from '@zombio/contracts';

import { assertIdentifier } from './rules';
import {
  GAME_RULE_VERSION,
  type ParticipantSeed,
  type ParticipantSnapshot,
  type RoundSnapshot,
} from './types';

export interface CreateRoundInput {
  readonly roundId: string;
  readonly participants: readonly ParticipantSeed[];
}

export function createRound(input: CreateRoundInput): RoundSnapshot {
  assertIdentifier(input.roundId, 'Round ID');
  const participantIds = new Set<string>();
  const playerIds = new Set<string>();
  const participants = input.participants.map(
    ({ participantId, playerId }): ParticipantSnapshot => {
      assertIdentifier(participantId, 'Participant ID');
      assertIdentifier(playerId, 'Player ID');
      if (participantIds.has(participantId)) {
        throw new TypeError(`Duplicate participant ID: ${participantId}`);
      }
      if (playerIds.has(playerId)) {
        throw new TypeError(`Duplicate player ID: ${playerId}`);
      }
      participantIds.add(participantId);
      playerIds.add(playerId);
      return {
        participantId,
        playerId,
        state: 'survivor',
        isInitialZombie: false,
        infectedAt: null,
        immunityEndsAt: null,
        incubationEndsAt: null,
        pendingInfectionAttemptId: null,
        conversionSequence: null,
        forfeitedAt: null,
        forfeitReason: null,
      };
    },
  );

  const state: RoundSnapshot = {
    id: input.roundId,
    ruleVersion: GAME_RULE_VERSION,
    status: 'scheduled',
    startedAt: null,
    endedAt: null,
    selectionSeed: null,
    initialZombieParticipantId: null,
    participants,
    infections: [],
    winnerParticipantId: null,
    winnerPlayerId: null,
    outcome: null,
    revision: 0,
    lastEventAt: null,
    appliedCommandIds: [],
  };
  assertRoundInvariants(state);
  return state;
}

function isZombie(state: ParticipantState): boolean {
  return state === 'zombie_incubating' || state === 'zombie_active';
}

export function assertRoundInvariants(state: RoundSnapshot): void {
  assertIdentifier(state.id, 'Round ID');
  if (!Number.isSafeInteger(state.revision) || state.revision < 0) {
    throw new Error('Round revision must be a non-negative safe integer');
  }
  const participantIds = new Set<string>();
  const playerIds = new Set<string>();
  const pendingTargets = new Set<string>();
  const infectionIds = new Set<string>();

  for (const infection of state.infections) {
    if (infectionIds.has(infection.id)) {
      throw new Error(`Duplicate infection attempt ID: ${infection.id}`);
    }
    infectionIds.add(infection.id);
    if (infection.status === 'pending') {
      if (pendingTargets.has(infection.targetParticipantId)) {
        throw new Error(
          `Participant has multiple pending infections: ${infection.targetParticipantId}`,
        );
      }
      pendingTargets.add(infection.targetParticipantId);
    }
  }

  let initialZombieCount = 0;
  for (const participant of state.participants) {
    if (participantIds.has(participant.participantId) || playerIds.has(participant.playerId)) {
      throw new Error('Round contains duplicate participant or player IDs');
    }
    participantIds.add(participant.participantId);
    playerIds.add(participant.playerId);
    if (participant.isInitialZombie) {
      initialZombieCount += 1;
    }
    if (participant.state === 'infection_pending') {
      if (
        participant.pendingInfectionAttemptId === null ||
        !pendingTargets.has(participant.participantId)
      ) {
        throw new Error(
          `Pending participant lacks a pending infection: ${participant.participantId}`,
        );
      }
    } else if (participant.pendingInfectionAttemptId !== null) {
      throw new Error(
        `Non-pending participant references an infection: ${participant.participantId}`,
      );
    }
    if (isZombie(participant.state) !== (participant.infectedAt !== null)) {
      throw new Error(
        `Participant infection timestamp conflicts with state: ${participant.participantId}`,
      );
    }
    if ((participant.state === 'zombie_incubating') !== (participant.incubationEndsAt !== null)) {
      throw new Error(
        `Participant incubation deadline conflicts with state: ${participant.participantId}`,
      );
    }
    if (participant.isInitialZombie && participant.conversionSequence !== null) {
      throw new Error('Initial zombie cannot have a survivor conversion sequence');
    }
    if (participant.conversionSequence !== null && !isZombie(participant.state)) {
      throw new Error('Converted participant must remain a zombie');
    }
    if ((participant.forfeitedAt === null) !== (participant.forfeitReason === null)) {
      throw new Error('Forfeit time and reason must be set together');
    }
  }

  if (state.status === 'scheduled') {
    if (state.revision !== 0 || initialZombieCount !== 0 || state.startedAt !== null) {
      throw new Error('Scheduled round cannot contain gameplay transitions');
    }
  } else if (state.status === 'active' || state.status === 'completed') {
    if (
      initialZombieCount !== 1 ||
      state.initialZombieParticipantId === null ||
      state.startedAt === null
    ) {
      throw new Error('Started round must contain exactly one initial zombie');
    }
  }

  if (state.status === 'completed') {
    if (state.endedAt === null || state.outcome === null) {
      throw new Error('Completed round requires an outcome and end time');
    }
    if (state.outcome === 'winner') {
      const winner = state.participants.find(
        ({ participantId }) => participantId === state.winnerParticipantId,
      );
      if (
        winner === undefined ||
        winner.playerId !== state.winnerPlayerId ||
        winner.conversionSequence === null ||
        winner.forfeitedAt !== null
      ) {
        throw new Error('Winner must be an eligible converted participant');
      }
    } else if (state.winnerParticipantId !== null || state.winnerPlayerId !== null) {
      throw new Error('No-winner outcome cannot name a winner');
    }
  } else if (
    state.outcome !== null ||
    state.winnerParticipantId !== null ||
    state.winnerPlayerId !== null
  ) {
    throw new Error('Only a completed round can have an outcome');
  }
}
