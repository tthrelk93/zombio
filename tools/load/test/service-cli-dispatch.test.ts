import { describe, expect, it } from 'vitest';

import { resolveServiceLoadDispatch } from '../src/service-cli';

describe('real-service CLI dispatch canary', () => {
  it('dispatches smoke to the sealed real-service smoke profile', () => {
    expect(resolveServiceLoadDispatch(['smoke'])).toMatchObject({
      profile: 'smoke',
      enrolledPlayers: 100,
      activePlayers: 25,
      durationSeconds: 30,
      p95BudgetMs: 500,
    });
  });

  it('dispatches the no-argument benchmark wrapper to the sealed acceptance profile', () => {
    expect(resolveServiceLoadDispatch(['benchmark'])).toMatchObject({
      profile: 'benchmark',
      enrolledPlayers: 10_000,
      activePlayers: 2_000,
      durationSeconds: 1_800,
      p95BudgetMs: 500,
    });
  });
});
