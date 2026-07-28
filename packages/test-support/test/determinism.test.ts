import { describe, expect, it } from 'vitest';

import { DeterministicIdFactory, ManualClock, ScenarioBuilder, SeededRandom } from '../src';

describe('deterministic test support', () => {
  it('replays seeded random values', () => {
    const first = new SeededRandom(42);
    const second = new SeededRandom(42);
    expect([first.next(), first.next(), first.next()]).toEqual([
      second.next(),
      second.next(),
      second.next(),
    ]);
  });

  it('uses a monotonic manually advanced clock', () => {
    const clock = new ManualClock();
    expect(clock.advanceBy(60_000).toISOString()).toBe('2026-01-01T00:01:00.000Z');
    expect(() => clock.set('2025-01-01T00:00:00.000Z')).toThrow(/backward/);
  });

  it('generates reproducible UUID-shaped identifiers and scenarios', () => {
    const ids = new DeterministicIdFactory(42);
    expect(ids.next()).toBe('0000002a-0000-4000-8000-000000000001');
    const scenario = new ScenarioBuilder(7).addParticipant('Alpha').addParticipant('Bravo').build();
    expect(scenario.participants.map(({ player }) => player.displayName)).toEqual([
      'Alpha',
      'Bravo',
    ]);
  });
});
