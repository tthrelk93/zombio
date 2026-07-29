import type { RoundSnapshot } from '@zombio/game-engine';

export interface GameStateDeadline {
  readonly kind: 'state-transition';
  readonly roundId: string;
  readonly dueAt: Date;
}

export function gameStateDeadlines(state: RoundSnapshot | null): readonly GameStateDeadline[] {
  if (state === null || state.status !== 'active') return [];
  const deadlines: GameStateDeadline[] = [];
  const add = (dueAt: number | null) => {
    if (dueAt !== null) {
      deadlines.push({ kind: 'state-transition', roundId: state.id, dueAt: new Date(dueAt) });
    }
  };

  add(state.safetyEndsAt);
  for (const infection of state.infections) {
    if (infection.status === 'pending') add(infection.reversalDeadline);
  }
  for (const participant of state.participants) {
    if (participant.state === 'zombie_incubating') add(participant.incubationEndsAt);
  }

  if (state.finalStandEndsAt !== null && state.finalStandSurvivorParticipantId !== null) {
    const survivor = state.participants.find(
      ({ participantId }) => participantId === state.finalStandSurvivorParticipantId,
    );
    const pending = state.infections.find(
      ({ id, status }) => id === survivor?.pendingInfectionAttemptId && status === 'pending',
    );
    add(Math.max(state.finalStandEndsAt, pending?.reversalDeadline ?? state.finalStandEndsAt));
  }

  return deadlines
    .sort((left, right) => left.dueAt.getTime() - right.dueAt.getTime())
    .filter(
      (deadline, index, all) =>
        all.findIndex((candidate) => candidate.dueAt.getTime() === deadline.dueAt.getTime()) ===
        index,
    );
}
