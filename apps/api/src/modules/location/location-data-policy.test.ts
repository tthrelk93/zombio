import { describe, expect, it, vi } from 'vitest';

import { LocationDataPolicy, type LocationPolicyMutation } from './location-data-policy';

function mutation(
  kind: LocationPolicyMutation['kind'],
  status: NonNullable<LocationPolicyMutation['state']>['status'] = 'active',
): LocationPolicyMutation {
  return {
    kind,
    state: {
      id: 'round-1',
      status,
      participants: [
        { playerId: 'active-player', forfeitedAt: null },
        { playerId: 'forfeited-player', forfeitedAt: 1 },
      ],
    },
  };
}

describe('location data policy', () => {
  it('keeps account-wide and round-scoped deletion distinct', async () => {
    const deletePlayer = vi.fn(async () => undefined);
    const deleteRound = vi.fn(async () => undefined);
    const policy = new LocationDataPolicy(
      { deletePlayer, deleteRound, reconcile: vi.fn(async () => 0) },
      {
        accountPlayerIds: vi.fn(async () => ['player-1', 'player-2']),
        mayTrack: vi.fn(async () => true),
      },
    );

    await policy.deleteAccount('account-1');
    await policy.deleteRound('round-1', 'player-1');

    expect(deletePlayer.mock.calls).toEqual([['player-1'], ['player-2']]);
    expect(deleteRound).toHaveBeenCalledWith('round-1', 'player-1');
  });

  it('cleans forfeited players for applied and duplicate mutations', async () => {
    const deleteRound = vi.fn(async () => undefined);
    const policy = new LocationDataPolicy(
      { deletePlayer: vi.fn(), deleteRound, reconcile: vi.fn(async () => 0) },
      { accountPlayerIds: vi.fn(async () => []), mayTrack: vi.fn(async () => true) },
    );

    await policy.afterMutation(mutation('applied'));
    await policy.afterMutation(mutation('duplicate'));

    expect(deleteRound.mock.calls).toEqual([
      ['round-1', 'forfeited-player'],
      ['round-1', 'forfeited-player'],
    ]);
  });

  it('cleans every participant when a round becomes terminal', async () => {
    const deleteRound = vi.fn(async () => undefined);
    const policy = new LocationDataPolicy(
      { deletePlayer: vi.fn(), deleteRound, reconcile: vi.fn(async () => 0) },
      { accountPlayerIds: vi.fn(async () => []), mayTrack: vi.fn(async () => true) },
    );

    await policy.afterMutation(mutation('applied', 'completed'));

    expect(deleteRound.mock.calls).toEqual([
      ['round-1', 'active-player'],
      ['round-1', 'forfeited-player'],
    ]);
  });
});
