import { GAME_RULES, REST_ROUTES } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('game runtime integration canary', () => {
  it('collects the game runtime contract filter', () => {
    expect(GAME_RULES.infectionRadiusMeters).toBeGreaterThan(0);
    expect(REST_ROUTES.startInfection.method).toBe('POST');
  });
});
