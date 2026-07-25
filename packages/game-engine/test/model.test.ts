import { GAME_RULES } from '@zombio/contracts';
import { SeededRandom } from '@zombio/test-support';
import { describe, expect, it } from 'vitest';

import {
  applyGameCommand,
  assertRoundInvariants,
  createRound,
  replayRound,
  type GameCommand,
  type GameEvent,
} from '../src';

describe('deterministic model sequences', () => {
  it('preserves invariants and replay equivalence across generated command histories', () => {
    for (let seed = 0; seed < 100; seed += 1) {
      const random = new SeededRandom(seed);
      const initial = createRound({
        roundId: `round-${seed}`,
        participants: Array.from({ length: 6 }, (_, index) => ({
          participantId: `participant-${index}`,
          playerId: `player-${index}`,
        })),
      });
      const events: GameEvent[] = [];
      let state = initial;
      let now = 10_000;
      let commandCounter = 0;
      let attemptCounter = 0;

      const execute = (command: GameCommand) => {
        const transition = applyGameCommand(state, command);
        state = transition.state;
        events.push(...transition.events);
        assertRoundInvariants(state);
      };

      execute({ type: 'round.start', commandId: 'start', at: now, seed });
      for (let step = 0; step < 80 && state.status === 'active'; step += 1) {
        now += random.integer(0, 2_000);
        commandCounter += 1;
        const commandId = `command-${commandCounter}`;
        const activeZombies = state.participants.filter(
          (participant) =>
            participant.state === 'zombie_active' && participant.forfeitedAt === null,
        );
        const survivors = state.participants.filter(
          (participant) => participant.state === 'survivor' && participant.forfeitedAt === null,
        );
        const pending = state.infections.filter(({ status }) => status === 'pending');
        const choice = random.integer(0, 5);

        if (choice === 0 && activeZombies.length > 0 && survivors.length > 0) {
          attemptCounter += 1;
          execute({
            type: 'infection.start',
            commandId,
            at: now,
            attemptId: `attempt-${attemptCounter}`,
            attackerParticipantId: random.pick(activeZombies).participantId,
            targetParticipantId: random.pick(survivors).participantId,
            proximityEvidenceId: `proximity-${attemptCounter}`,
          });
        } else if (choice === 1 && pending.length > 0) {
          execute({
            type: 'infection.reverse',
            commandId,
            at: now,
            infectionAttemptId: random.pick(pending).id,
          });
        } else if (choice === 2) {
          now += GAME_RULES.reversalWindowMs;
          execute({ type: 'time.advance', commandId, at: now });
        } else if (choice === 3) {
          const eligible = state.participants.filter(({ forfeitedAt }) => forfeitedAt === null);
          if (eligible.length > 0) {
            execute({
              type: 'participant.forfeit',
              commandId,
              at: now,
              participantId: random.pick(eligible).participantId,
              reason: 'location_timeout',
            });
          }
        } else {
          now += GAME_RULES.incubationDurationMs;
          execute({ type: 'time.advance', commandId, at: now });
        }
      }

      expect(replayRound(initial, events)).toEqual(state);
      expect(new Set(state.appliedCommandIds).size).toBe(state.appliedCommandIds.length);
    }
  });
});
