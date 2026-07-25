import { describe, expect, it } from 'vitest';
import {
  buildAccount,
  buildParticipant,
  buildRound,
  createFixtureContext,
  FakeClock,
} from '../src/index.js';

describe('deterministic test support', () => {
  it('repeats IDs, clocks, and fixtures from the same seed', () => {
    const makeFixture = () => {
      const context = createFixtureContext();
      const account = buildAccount(context);
      const round = buildRound(context);
      return {
        account,
        round,
        participant: buildParticipant(context, round, account),
      };
    };
    expect(makeFixture()).toEqual(makeFixture());
  });

  it('advances time only when explicitly requested', () => {
    const clock = new FakeClock();
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(clock.advanceByMs(60_000).toISOString()).toBe(
      '2026-01-01T00:01:00.000Z',
    );
  });
});
