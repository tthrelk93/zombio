import { createHash } from 'node:crypto';

import type { GameRuntimeMutation } from '../modules/game';
import { gameStateDeadlines } from '../modules/game/deadlines';

export interface GameDeadline {
  readonly kind: 'round-start' | 'state-transition';
  readonly roundId: string;
  readonly dueAt: Date;
}

export interface GameTimerStore {
  schedule(deadline: GameDeadline): Promise<void>;
  claimDue(now: Date, limit: number): Promise<readonly GameDeadline[]>;
}

export interface GameTimerRepository {
  startRound(input: {
    readonly roundId: string;
    readonly commandId: string;
    readonly now: Date;
    readonly seed: number;
  }): Promise<GameRuntimeMutation>;
  advanceTime(input: {
    readonly roundId: string;
    readonly commandId: string;
    readonly now: Date;
  }): Promise<GameRuntimeMutation>;
  listPendingDeadlines(limit: number): Promise<readonly GameDeadline[]>;
}

export interface RedisGameTimerClient {
  zAdd(key: string, entry: { readonly score: number; readonly value: string }): Promise<unknown>;
  eval(
    script: string,
    options: {
      readonly keys: readonly string[];
      readonly arguments: readonly string[];
    },
  ): Promise<unknown>;
}

interface TimerEnvelope {
  readonly version: 1;
  readonly kind: GameDeadline['kind'];
  readonly roundId: string;
  readonly dueAt: string;
}

const CLAIM_DUE_SCRIPT = `
local values = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, ARGV[2])
if #values > 0 then
  redis.call('ZREM', KEYS[1], unpack(values))
end
return values
`;

function assertDeadline(deadline: GameDeadline): void {
  if (!Number.isFinite(deadline.dueAt.getTime())) {
    throw new RangeError('Game deadline must be a valid instant');
  }
  if (deadline.roundId.length === 0 || deadline.roundId.includes('\0')) {
    throw new TypeError('Game deadline round ID must be non-empty');
  }
}

function encode(deadline: GameDeadline): string {
  const envelope: TimerEnvelope = {
    version: 1,
    kind: deadline.kind,
    roundId: deadline.roundId,
    dueAt: deadline.dueAt.toISOString(),
  };
  return JSON.stringify(envelope);
}

function decode(value: unknown): GameDeadline | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value) as Partial<TimerEnvelope>;
    if (
      parsed.version !== 1 ||
      (parsed.kind !== 'round-start' && parsed.kind !== 'state-transition') ||
      typeof parsed.roundId !== 'string' ||
      typeof parsed.dueAt !== 'string'
    ) {
      return null;
    }
    const dueAt = new Date(parsed.dueAt);
    if (!Number.isFinite(dueAt.getTime())) return null;
    return { kind: parsed.kind, roundId: parsed.roundId, dueAt };
  } catch {
    return null;
  }
}

function claimedValues(value: unknown): readonly unknown[] {
  if (Array.isArray(value)) return value;
  return [];
}

function stableSeed(roundId: string): number {
  return createHash('sha256').update(roundId, 'utf8').digest().readUInt32BE(0);
}

export class RedisGameTimerStore implements GameTimerStore {
  constructor(
    private readonly client: RedisGameTimerClient,
    private readonly key = 'zombio:game-runtime:v1:deadlines',
  ) {}

  async schedule(deadline: GameDeadline): Promise<void> {
    assertDeadline(deadline);
    await this.client.zAdd(this.key, {
      score: deadline.dueAt.getTime(),
      value: encode(deadline),
    });
  }

  async claimDue(now: Date, limit: number): Promise<readonly GameDeadline[]> {
    if (!Number.isFinite(now.getTime())) throw new RangeError('now must be a valid instant');
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError('Game timer claim limit must be positive');
    }
    const result = await this.client.eval(CLAIM_DUE_SCRIPT, {
      keys: [this.key],
      arguments: [String(now.getTime()), String(limit)],
    });
    return claimedValues(result)
      .map(decode)
      .filter((deadline): deadline is GameDeadline => deadline !== null);
  }
}

export class GameDeadlineRecovery {
  constructor(
    private readonly repository: Pick<GameTimerRepository, 'listPendingDeadlines'>,
    private readonly timers: GameTimerStore,
  ) {}

  async reconcile(limit: number): Promise<number> {
    const deadlines = await this.repository.listPendingDeadlines(limit);
    for (const deadline of deadlines) await this.timers.schedule(deadline);
    return deadlines.length;
  }
}

export class GameTimerWorker {
  constructor(
    private readonly dependencies: {
      readonly repository: GameTimerRepository;
      readonly timers: GameTimerStore;
      readonly afterMutation?: (mutation: GameRuntimeMutation) => Promise<void>;
      readonly onMutation?: (mutation: GameRuntimeMutation) => Promise<void>;
    },
  ) {}

  async runOnce(now: Date, limit: number): Promise<number> {
    const deadlines = await this.dependencies.timers.claimDue(now, limit);
    for (const deadline of deadlines) {
      let mutation: GameRuntimeMutation;
      try {
        mutation =
          deadline.kind === 'round-start'
            ? await this.dependencies.repository.startRound({
                roundId: deadline.roundId,
                commandId: `timer:round-start:${deadline.roundId}`,
                now,
                seed: stableSeed(deadline.roundId),
              })
            : await this.dependencies.repository.advanceTime({
                roundId: deadline.roundId,
                commandId: `timer:state-transition:${deadline.roundId}:${deadline.dueAt.getTime()}`,
                now,
              });
        for (const nextDeadline of gameStateDeadlines(mutation.state)) {
          await this.dependencies.timers.schedule(nextDeadline);
        }
        await this.dependencies.afterMutation?.(mutation);
      } catch (error) {
        await this.dependencies.timers.schedule(deadline);
        throw error;
      }
      if (this.dependencies.onMutation !== undefined && mutation.events.length > 0) {
        await this.dependencies.onMutation(mutation).catch(() => undefined);
      }
    }
    return deadlines.length;
  }
}
