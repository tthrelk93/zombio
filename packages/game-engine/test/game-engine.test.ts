import { GAME_RULES } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

import {
  activeSurvivorCount,
  applyGameCommand,
  assertRoundInvariants,
  createRound,
  replayRound,
  selectInitialZombie,
  type GameCommand,
  type GameEvent,
  type RoundSnapshot,
} from '../src';

const START_AT = 1_000_000;

function participantSeeds(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    participantId: `participant-${index + 1}`,
    playerId: `player-${String(index + 1).padStart(2, '0')}`,
  }));
}

function apply(
  state: RoundSnapshot,
  command: GameCommand,
  history: GameEvent[] = [],
): RoundSnapshot {
  const transition = applyGameCommand(state, command);
  history.push(...transition.events);
  return transition.state;
}

function startRound(
  count = 3,
  seed = 42,
): {
  initial: RoundSnapshot;
  state: RoundSnapshot;
  history: GameEvent[];
} {
  const initial = createRound({ roundId: 'round-1', participants: participantSeeds(count) });
  const history: GameEvent[] = [];
  const state = apply(
    initial,
    { type: 'round.start', commandId: 'start', at: START_AT, seed },
    history,
  );
  return { initial, state, history };
}

function roles(state: RoundSnapshot) {
  const initialZombie = state.participants.find(({ isInitialZombie }) => isInitialZombie);
  const survivors = state.participants.filter(({ state: role }) => role === 'survivor');
  if (initialZombie === undefined) {
    throw new Error('Expected an initial zombie');
  }
  return { initialZombie, survivors };
}

describe('round start and deterministic replay', () => {
  it('selects one initial zombie from stable player ordering and records the seed', () => {
    const participants = participantSeeds(5);
    const reversed = [...participants].reverse();
    expect(selectInitialZombie(participants, 97)).toBe(selectInitialZombie(reversed, 97));

    const { initial, state, history } = startRound(5, 97);
    expect(state.status).toBe('active');
    expect(state.selectionSeed).toBe(97);
    expect(state.participants.filter(({ state: role }) => role === 'zombie_active')).toHaveLength(
      1,
    );
    expect(
      state.participants.find(({ isInitialZombie }) => isInitialZombie)?.incubationEndsAt,
    ).toBeNull();
    expect(replayRound(initial, history)).toEqual(state);
  });

  it('cancels a round with fewer than three participants without selecting a zombie', () => {
    const initial = createRound({ roundId: 'small-round', participants: participantSeeds(2) });
    const transition = applyGameCommand(initial, {
      type: 'round.start',
      commandId: 'start-small',
      at: START_AT,
      seed: 1,
    });
    expect(transition.state.status).toBe('canceled');
    expect(transition.state.initialZombieParticipantId).toBeNull();
    expect(transition.events.map(({ type }) => type)).toEqual(['round.canceled']);
  });
});

describe('infection boundaries', () => {
  it('lets the initial zombie infect immediately and permits only one pending infection', () => {
    const { state: started } = startRound();
    const { initialZombie, survivors } = roles(started);
    const target = survivors[0];
    if (target === undefined) throw new Error('Expected a survivor');
    const command = {
      type: 'infection.start',
      commandId: 'infect-1',
      at: START_AT,
      attemptId: 'attempt-1',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: target.participantId,
      proximityEvidenceId: 'proximity-1',
    } as const;
    const accepted = applyGameCommand(started, command);
    expect(accepted.commandStatus).toBe('applied');
    expect(accepted.state.infections[0]?.reversalDeadline).toBe(
      START_AT + GAME_RULES.reversalWindowMs,
    );

    const duplicate = applyGameCommand(accepted.state, command);
    expect(duplicate.commandStatus).toBe('duplicate');
    expect(duplicate.events).toEqual([]);
    expect(duplicate.state).toBe(accepted.state);

    const concurrent = applyGameCommand(accepted.state, {
      ...command,
      commandId: 'infect-concurrent',
      attemptId: 'attempt-concurrent',
    });
    expect(concurrent.commandStatus).toBe('rejected');
    expect(concurrent.rejectionReason).toBe('infection_already_pending');
  });

  it('accepts reversal only before 60 seconds and starts immunity at acceptance', () => {
    const { state: started } = startRound(3);
    const { initialZombie, survivors } = roles(started);
    const target = survivors[0];
    if (target === undefined) throw new Error('Expected a survivor');
    let state = apply(started, {
      type: 'infection.start',
      commandId: 'infect-1',
      at: START_AT,
      attemptId: 'attempt-1',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: target.participantId,
      proximityEvidenceId: 'proximity-1',
    });
    const reversedAt = START_AT + GAME_RULES.reversalWindowMs - 1;
    state = apply(state, {
      type: 'infection.reverse',
      commandId: 'reverse-1',
      at: reversedAt,
      infectionAttemptId: 'attempt-1',
    });
    const reversedTarget = state.participants.find(
      ({ participantId }) => participantId === target.participantId,
    );
    const immunityEndsAt = reversedAt + GAME_RULES.immunityDurationMs;
    expect(reversedTarget?.state).toBe('survivor');
    expect(reversedTarget?.immunityEndsAt).toBe(immunityEndsAt);

    const immuneAttempt = applyGameCommand(state, {
      type: 'infection.start',
      commandId: 'infect-immune',
      at: immunityEndsAt - 1,
      attemptId: 'attempt-immune',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: target.participantId,
      proximityEvidenceId: 'proximity-2',
    });
    expect(immuneAttempt.rejectionReason).toBe('target_immune');

    const boundaryAttempt = applyGameCommand(immuneAttempt.state, {
      type: 'infection.start',
      commandId: 'infect-boundary',
      at: immunityEndsAt,
      attemptId: 'attempt-boundary',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: target.participantId,
      proximityEvidenceId: 'proximity-3',
    });
    expect(boundaryAttempt.commandStatus).toBe('applied');
  });

  it('converts at the exact deadline before a simultaneous reversal', () => {
    const { state: started } = startRound(3);
    const { initialZombie, survivors } = roles(started);
    const target = survivors[0];
    if (target === undefined) throw new Error('Expected a survivor');
    let state = apply(started, {
      type: 'infection.start',
      commandId: 'infect-1',
      at: START_AT,
      attemptId: 'attempt-1',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: target.participantId,
      proximityEvidenceId: 'proximity-1',
    });
    const deadline = START_AT + GAME_RULES.reversalWindowMs;
    const transition = applyGameCommand(state, {
      type: 'infection.reverse',
      commandId: 'reverse-at-deadline',
      at: deadline,
      infectionAttemptId: 'attempt-1',
    });
    state = transition.state;
    expect(transition.commandStatus).toBe('rejected');
    expect(transition.events.map(({ type }) => type)).toEqual([
      'infection.confirmed',
      'round.final_stand_started',
      'command.rejected',
    ]);
    const converted = state.participants.find(
      ({ participantId }) => participantId === target.participantId,
    );
    expect(converted?.state).toBe('zombie_incubating');
    expect(converted?.infectedAt).toBe(deadline);
    expect(converted?.incubationEndsAt).toBe(deadline + GAME_RULES.incubationDurationMs);
  });

  it('activates a converted zombie exactly one hour after conversion', () => {
    const { state: started } = startRound(4);
    const { initialZombie, survivors } = roles(started);
    const target = survivors[0];
    if (target === undefined) throw new Error('Expected a survivor');
    let state = apply(started, {
      type: 'infection.start',
      commandId: 'infect-1',
      at: START_AT,
      attemptId: 'attempt-1',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: target.participantId,
      proximityEvidenceId: 'proximity-1',
    });
    const confirmedAt = START_AT + GAME_RULES.reversalWindowMs;
    const activeAt = confirmedAt + GAME_RULES.incubationDurationMs;
    state = apply(state, { type: 'time.advance', commandId: 'before-active', at: activeAt - 1 });
    expect(
      state.participants.find(({ participantId }) => participantId === target.participantId)?.state,
    ).toBe('zombie_incubating');
    state = apply(state, { type: 'time.advance', commandId: 'at-active', at: activeAt });
    expect(
      state.participants.find(({ participantId }) => participantId === target.participantId)?.state,
    ).toBe('zombie_active');
  });
});

describe('forfeit and conclusion rules', () => {
  it('ends with a zombie win when every survivor forfeits', () => {
    const { state: started } = startRound(3);
    const [first, survivor] = roles(started).survivors;
    if (first === undefined || survivor === undefined) throw new Error('Expected survivors');
    const finalStand = applyGameCommand(started, {
      type: 'participant.forfeit',
      commandId: 'forfeit-first',
      at: START_AT + 1,
      participantId: first.participantId,
      reason: 'location_timeout',
    });
    const transition = applyGameCommand(finalStand.state, {
      type: 'participant.forfeit',
      commandId: 'forfeit-last',
      at: START_AT + 2,
      participantId: survivor.participantId,
      reason: 'location_timeout',
    });
    expect(transition.state.status).toBe('completed');
    expect(transition.state.outcome).toBe('no-winner');
    expect(transition.state.winnerPlayerId).toBeNull();
    expect(transition.events.map(({ type }) => type)).toEqual([
      'participant.forfeited',
      'round.concluded',
    ]);
  });

  it('records a zombie win when simultaneous confirmations consume the final survivor', () => {
    const { state: started } = startRound(3);
    const { initialZombie, survivors } = roles(started);
    const first = survivors[0];
    const second = survivors[1];
    if (first === undefined || second === undefined) throw new Error('Expected two survivors');
    let state = apply(started, {
      type: 'infection.start',
      commandId: 'infect-first',
      at: START_AT + 1,
      attemptId: 'attempt-first',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: first.participantId,
      proximityEvidenceId: 'proximity-first',
    });
    state = apply(state, {
      type: 'infection.start',
      commandId: 'infect-second',
      at: START_AT + 1,
      attemptId: 'attempt-second',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: second.participantId,
      proximityEvidenceId: 'proximity-second',
    });
    state = apply(state, {
      type: 'time.advance',
      commandId: 'confirm-both',
      at: START_AT + 1 + GAME_RULES.reversalWindowMs,
    });
    expect(state.status).toBe('completed');
    expect(state.outcome).toBe('no-winner');
    expect(state.winningSide).toBe('zombies');
    expect(state.winnerParticipantId).toBeNull();
    const firstSequence = state.participants.find(
      ({ participantId }) => participantId === first.participantId,
    )?.conversionSequence;
    const secondSequence = state.participants.find(
      ({ participantId }) => participantId === second.participantId,
    )?.conversionSequence;
    expect(secondSequence).toBeGreaterThan(firstSequence ?? Number.MAX_SAFE_INTEGER);
  });

  it('cancels a pending infection when its target forfeits', () => {
    const { state: started } = startRound(3);
    const { initialZombie, survivors } = roles(started);
    const target = survivors[0];
    if (target === undefined) throw new Error('Expected a survivor');
    let state = apply(started, {
      type: 'infection.start',
      commandId: 'infect-1',
      at: START_AT,
      attemptId: 'attempt-1',
      attackerParticipantId: initialZombie.participantId,
      targetParticipantId: target.participantId,
      proximityEvidenceId: 'proximity-1',
    });
    state = apply(state, {
      type: 'participant.forfeit',
      commandId: 'forfeit-target',
      at: START_AT + 1,
      participantId: target.participantId,
      reason: 'safety_block',
    });
    expect(state.infections[0]?.status).toBe('canceled');
    expect(activeSurvivorCount(state)).toBe(1);
    assertRoundInvariants(state);
  });
});
