import { describe, expect, it, vi } from 'vitest';

import type { GameRuntimeMutation } from '../modules/game';

import {
  GameDeadlineRecovery,
  GameTimerWorker,
  RedisGameTimerStore,
  type GameDeadline,
  type RedisGameTimerClient,
} from './game-timers';

describe('game runtime timers', () => {
  it('claims Redis deadlines atomically through the Lua boundary', async () => {
    let encoded = '';
    const client: RedisGameTimerClient = {
      zAdd: async (_key, entry) => {
        encoded = entry.value;
        return 1;
      },
      eval: async () => [encoded],
    };
    const timers = new RedisGameTimerStore(client, 'test:game-deadlines');
    const deadline: GameDeadline = {
      kind: 'state-transition',
      roundId: '10000000-0000-4000-8000-000000000001',
      dueAt: new Date('2026-07-27T18:02:00.000Z'),
    };
    await timers.schedule(deadline);
    await expect(timers.claimDue(deadline.dueAt, 10)).resolves.toEqual([deadline]);
  });

  it('rebuilds missing Redis timers from PostgreSQL deadlines and applies due work once', async () => {
    const deadline: GameDeadline = {
      kind: 'state-transition',
      roundId: '10000000-0000-4000-8000-000000000001',
      dueAt: new Date('2026-07-27T18:02:00.000Z'),
    };
    const queued: GameDeadline[] = [];
    const timers = {
      schedule: async (value: GameDeadline) => {
        queued.push(value);
      },
      claimDue: async () => queued.splice(0),
    };
    const advanceTime = vi.fn(async () => ({
      kind: 'applied' as const,
      rejectionReason: null,
      events: [],
      state: null,
    }));
    const repository = {
      startRound: vi.fn(),
      advanceTime,
      listPendingDeadlines: async () => [deadline],
    };
    const recovery = new GameDeadlineRecovery(repository, timers);
    await expect(recovery.reconcile(100)).resolves.toBe(1);
    const worker = new GameTimerWorker({ repository, timers });
    await expect(worker.runOnce(new Date('2026-07-27T18:03:00.000Z'), 10)).resolves.toBe(1);
    expect(advanceTime).toHaveBeenCalledWith({
      roundId: deadline.roundId,
      commandId: `timer:state-transition:${deadline.roundId}:${deadline.dueAt.getTime()}`,
      now: new Date('2026-07-27T18:03:00.000Z'),
    });
  });

  it('retries a committed duplicate until required cleanup succeeds', async () => {
    const deadline: GameDeadline = {
      kind: 'state-transition',
      roundId: '10000000-0000-4000-8000-000000000001',
      dueAt: new Date('2026-07-27T18:02:00.000Z'),
    };
    const queued = [deadline];
    const timers = {
      schedule: vi.fn(async (value: GameDeadline) => {
        queued.push(value);
      }),
      claimDue: vi.fn(async () => queued.splice(0)),
    };
    const mutation = {
      kind: 'duplicate' as const,
      rejectionReason: null,
      events: [],
      state: null,
    };
    const afterMutation = vi
      .fn<(value: GameRuntimeMutation) => Promise<void>>()
      .mockRejectedValueOnce(new Error('transient Redis failure'))
      .mockResolvedValue(undefined);
    const repository = {
      startRound: vi.fn(),
      advanceTime: vi.fn(async () => mutation),
      listPendingDeadlines: vi.fn(async () => []),
    };
    const worker = new GameTimerWorker({ repository, timers, afterMutation });

    await expect(worker.runOnce(deadline.dueAt, 10)).rejects.toThrow('transient Redis failure');
    await expect(worker.runOnce(deadline.dueAt, 10)).resolves.toBe(1);
    expect(afterMutation).toHaveBeenCalledTimes(2);
  });
});
