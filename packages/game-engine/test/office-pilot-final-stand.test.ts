import { GAME_RULES } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

import { applyGameCommand, createRound, type RoundSnapshot } from '../src';

const START = Date.parse('2026-07-28T16:00:00.000Z');

function scheduled(count = 3, safetyEndsAt = START + GAME_RULES.maximumRoundDurationMs) {
  return createRound({
    roundId: '10000000-0000-4000-8000-000000000001',
    safetyEndsAt,
    participants: Array.from({ length: count }, (_, index) => ({
      participantId: `20000000-0000-4000-8000-00000000000${index + 1}`,
      playerId: `30000000-0000-4000-8000-00000000000${index + 1}`,
    })),
  });
}

function start(state = scheduled()): RoundSnapshot {
  return applyGameCommand(state, {
    type: 'round.start',
    commandId: 'round-start',
    at: START,
    seed: 7,
  }).state;
}

function roles(state: RoundSnapshot) {
  const zombie = state.participants.find(({ isInitialZombie }) => isInitialZombie);
  const survivors = state.participants.filter(({ state: role }) => role === 'survivor');
  if (zombie === undefined || survivors.length !== 2) throw new Error('Expected pilot roles');
  return { zombie, survivors };
}

describe('office pilot final stand', () => {
  it('requires three eligible participants', () => {
    const transition = applyGameCommand(scheduled(2), {
      type: 'round.start',
      commandId: 'round-start-small',
      at: START,
      seed: 7,
    });
    expect(transition.state.status).toBe('canceled');
    expect(transition.events.map(({ type }) => type)).toEqual(['round.canceled']);
  });

  it('locks one final stand to thirty minutes and awards the survivor at its deadline', () => {
    const started = start();
    const { survivors } = roles(started);
    const forfeited = applyGameCommand(started, {
      type: 'participant.forfeit',
      commandId: 'forfeit-first',
      at: START + 1,
      participantId: survivors[0]!.participantId,
      reason: 'voluntary',
    });
    expect(forfeited.events.map(({ type }) => type)).toEqual([
      'participant.forfeited',
      'round.final_stand_started',
    ]);
    expect(forfeited.state.finalStandEndsAt).toBe(START + 1 + GAME_RULES.finalStandDurationMs);
    expect(forfeited.state.finalStandSurvivorParticipantId).toBe(survivors[1]!.participantId);

    const ended = applyGameCommand(forfeited.state, {
      type: 'time.advance',
      commandId: 'final-stand-deadline',
      at: forfeited.state.finalStandEndsAt!,
    });
    expect(ended.state).toMatchObject({
      status: 'completed',
      winningSide: 'humans',
      winnerPlayerId: survivors[1]!.playerId,
      conclusionReason: 'final_stand',
    });
  });

  it('preserves the full reversal window for an infection accepted before the deadline', () => {
    const started = start();
    const { zombie, survivors } = roles(started);
    const finalStand = applyGameCommand(started, {
      type: 'participant.forfeit',
      commandId: 'forfeit-first',
      at: START + 1,
      participantId: survivors[0]!.participantId,
      reason: 'voluntary',
    }).state;
    const finalStandEndsAt = finalStand.finalStandEndsAt!;
    const infected = applyGameCommand(finalStand, {
      type: 'infection.start',
      commandId: 'last-second-infection',
      at: finalStandEndsAt - 1,
      attemptId: '40000000-0000-4000-8000-000000000001',
      attackerParticipantId: zombie.participantId,
      targetParticipantId: survivors[1]!.participantId,
      proximityEvidenceId: '50000000-0000-4000-8000-000000000001',
    }).state;
    const atDeadline = applyGameCommand(infected, {
      type: 'time.advance',
      commandId: 'observe-final-stand-deadline',
      at: finalStandEndsAt,
    });
    expect(atDeadline.state.status).toBe('active');

    const reversed = applyGameCommand(atDeadline.state, {
      type: 'infection.reverse',
      commandId: 'reverse-after-final-stand',
      at: finalStandEndsAt + 30_000,
      infectionAttemptId: '40000000-0000-4000-8000-000000000001',
    });
    expect(reversed.events.map(({ type }) => type)).toEqual([
      'infection.reversed',
      'round.concluded',
    ]);
    expect(reversed.state.winningSide).toBe('humans');
    expect(reversed.state.finalStandEndsAt).toBe(finalStandEndsAt);
  });

  it('applies the configured safety cutoff as a hard terminal deadline', () => {
    const safetyEndsAt = START + 2 * 60 * 60_000;
    const transition = applyGameCommand(start(scheduled(3, safetyEndsAt)), {
      type: 'time.advance',
      commandId: 'safety-cutoff',
      at: safetyEndsAt,
    });
    expect(transition.state).toMatchObject({
      status: 'completed',
      winningSide: null,
      conclusionReason: 'safety_cutoff',
      endedAt: safetyEndsAt,
    });
  });
});
