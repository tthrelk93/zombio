import { GAME_RULES } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('game engine project canary', () => {
  it('collects the frozen game timing contract', () => {
    expect(GAME_RULES.reversalWindowMs).toBe(60_000);
  });
});
