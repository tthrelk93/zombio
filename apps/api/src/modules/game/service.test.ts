import { describe, expect, it, vi } from 'vitest';

import { ApiModuleError } from '../auth/errors';
import { GameRuntimeService } from './service';
import type { GameRuntimeInfectionMutation, GameRuntimeStore, InfectionAttemptView } from './types';

const attempt: InfectionAttemptView = {
  id: '10000000-0000-4000-8000-000000000001',
  roundId: '20000000-0000-4000-8000-000000000001',
  status: 'pending',
  attemptedAt: '2026-07-27T18:00:00.000Z',
  reversalDeadline: '2026-07-27T18:02:00.000Z',
  reversedAt: null,
  confirmedAt: null,
};

const principal = {
  accountId: '30000000-0000-4000-8000-000000000001',
  playerId: '40000000-0000-4000-8000-000000000001',
  sessionId: '50000000-0000-4000-8000-000000000001',
  accountStatus: 'active' as const,
  adultEligible: true,
  currentConsent: true,
};

function result(
  overrides: Partial<GameRuntimeInfectionMutation> = {},
): GameRuntimeInfectionMutation {
  return {
    kind: 'applied',
    rejectionReason: null,
    events: [],
    state: null,
    attempt,
    ...overrides,
  };
}

describe('GameRuntimeService', () => {
  it('uses only the opaque proximity token to authorize a targetless infection', async () => {
    const startInfection = vi.fn(
      async (_input: Parameters<GameRuntimeStore['startInfection']>[0]) => result(),
    );
    const schedule = vi.fn(async () => undefined);
    const service = new GameRuntimeService({
      clock: { now: () => new Date('2026-07-27T18:00:00.000Z') },
      events: { publish: async () => undefined },
      store: {
        startInfection,
        reverseInfection: async () => result(),
      },
      timers: { schedule },
    });

    await expect(
      service.startInfection(attempt.roundId, principal, {
        idempotencyKey: 'infection-request-0001',
        proximityToken: 'opaque-proximity-capability',
      }),
    ).resolves.toEqual(attempt);

    expect(startInfection).toHaveBeenCalledWith(
      expect.objectContaining({
        attackerPlayerId: principal.playerId,
        roundId: attempt.roundId,
      }),
    );
    expect(startInfection.mock.calls[0]?.[0]).not.toHaveProperty('targetPlayerId');
    expect(schedule).toHaveBeenCalledWith({
      kind: 'state-transition',
      roundId: attempt.roundId,
      dueAt: new Date(attempt.reversalDeadline),
    });
  });

  it('collapses internal rule failures into a generic conflict', async () => {
    const service = new GameRuntimeService({
      clock: { now: () => new Date('2026-07-27T18:00:00.000Z') },
      events: { publish: async () => undefined },
      store: {
        startInfection: async () =>
          result({
            kind: 'rejected',
            rejectionReason: 'target_immune',
            attempt: null,
          }),
        reverseInfection: async () => result(),
      },
      timers: { schedule: async () => undefined },
    });

    const failure = await service
      .startInfection(attempt.roundId, principal, {
        idempotencyKey: 'infection-request-0002',
        proximityToken: 'opaque-proximity-capability',
      })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiModuleError);
    expect(failure).toMatchObject({
      code: 'CONFLICT',
      message: 'The infection attempt was rejected',
      statusCode: 409,
    });
  });
});
