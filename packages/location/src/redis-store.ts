import { LOCATION_POLICY } from './policy';
import type { LocationSource, RawLocationSample, TransientLocationStore } from './types';

interface RedisSample {
  readonly playerId: string;
  readonly roundId: string;
  readonly platform: 'ios' | 'android';
  readonly source?: LocationSource;
  readonly capturedAt: string;
  readonly receivedAt: string;
  readonly sequence: number;
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
  readonly horizontalAccuracyMeters: number;
  readonly speedMetersPerSecond: number | null;
  readonly isBackground: boolean;
}

interface RedisEnvelope {
  readonly samples: readonly RedisSample[];
}

export interface RedisLocationClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options: { readonly PX: number }): Promise<unknown>;
  del(keys: string | readonly string[]): Promise<number>;
  scanIterator?(options: {
    readonly MATCH: string;
    readonly COUNT: number;
  }): AsyncIterable<string | readonly string[]>;
}

export interface TransientLocationRecord {
  readonly playerId: string;
  readonly roundId: string;
}

function keyPart(value: string): string {
  return encodeURIComponent(value);
}

function toRedisSample(sample: RawLocationSample): RedisSample {
  return {
    ...sample,
    capturedAt: sample.capturedAt.toISOString(),
    receivedAt: sample.receivedAt.toISOString(),
  };
}

function isRedisSample(value: unknown): value is RedisSample {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<RedisSample>;
  return (
    typeof candidate.playerId === 'string' &&
    typeof candidate.roundId === 'string' &&
    (candidate.platform === 'ios' || candidate.platform === 'android') &&
    (candidate.source === undefined ||
      candidate.source === 'simulated' ||
      candidate.source === 'device_gps') &&
    typeof candidate.capturedAt === 'string' &&
    typeof candidate.receivedAt === 'string' &&
    typeof candidate.sequence === 'number' &&
    typeof candidate.latitudeDegrees === 'number' &&
    typeof candidate.longitudeDegrees === 'number' &&
    typeof candidate.horizontalAccuracyMeters === 'number' &&
    (candidate.speedMetersPerSecond === null ||
      typeof candidate.speedMetersPerSecond === 'number') &&
    typeof candidate.isBackground === 'boolean'
  );
}

function fromRedisSample(sample: RedisSample): RawLocationSample | null {
  const capturedAt = new Date(sample.capturedAt);
  const receivedAt = new Date(sample.receivedAt);
  if (!Number.isFinite(capturedAt.getTime()) || !Number.isFinite(receivedAt.getTime())) {
    return null;
  }
  return { ...sample, capturedAt, receivedAt };
}

function decode(value: string | null): RawLocationSample[] {
  if (value === null) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !Array.isArray((parsed as RedisEnvelope).samples)
    ) {
      return [];
    }
    return (parsed as RedisEnvelope).samples
      .filter(isRedisSample)
      .map(fromRedisSample)
      .filter((sample): sample is RawLocationSample => sample !== null);
  } catch {
    return [];
  }
}

export class RedisTransientLocationStore implements TransientLocationStore {
  constructor(
    private readonly client: RedisLocationClient,
    private readonly prefix = 'zombio:location:v1',
  ) {}

  private key(roundId: string, playerId: string): string {
    return `${this.prefix}:${keyPart(roundId)}:${keyPart(playerId)}`;
  }

  private record(key: string): TransientLocationRecord | null {
    const prefix = `${this.prefix}:`;
    if (!key.startsWith(prefix)) return null;
    const parts = key.slice(prefix.length).split(':');
    if (parts.length !== 2 || parts[0] === undefined || parts[1] === undefined) return null;
    try {
      return { roundId: decodeURIComponent(parts[0]), playerId: decodeURIComponent(parts[1]) };
    } catch {
      return null;
    }
  }

  private async keys(pattern: string): Promise<readonly string[]> {
    if (this.client.scanIterator === undefined) {
      throw new Error('Redis client must support scanIterator for location deletion');
    }
    const keys: string[] = [];
    for await (const result of this.client.scanIterator({ MATCH: pattern, COUNT: 100 })) {
      if (typeof result === 'string') keys.push(result);
      else keys.push(...result);
    }
    return keys;
  }

  async put(sample: RawLocationSample, ttlMs: number): Promise<void> {
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > LOCATION_POLICY.transientTtlMs) {
      throw new RangeError('Location TTL exceeds the raw-location privacy boundary');
    }
    const key = this.key(sample.roundId, sample.playerId);
    const samples = decode(await this.client.get(key))
      .filter((candidate) => candidate.sequence !== sample.sequence)
      .concat(sample)
      .sort((first, second) => first.sequence - second.sequence)
      .slice(-LOCATION_POLICY.requiredSamplePairs);
    const envelope: RedisEnvelope = { samples: samples.map(toRedisSample) };
    await this.client.set(key, JSON.stringify(envelope), { PX: ttlMs });
  }

  async getCurrent(roundId: string, playerId: string): Promise<RawLocationSample | null> {
    const samples = await this.getRecent(roundId, playerId, 1);
    return samples[0] ?? null;
  }

  async getRecent(
    roundId: string,
    playerId: string,
    limit: number,
  ): Promise<readonly RawLocationSample[]> {
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      throw new RangeError('Location history limit must be a positive integer');
    }
    const samples = decode(await this.client.get(this.key(roundId, playerId)));
    return samples.slice(-limit).reverse();
  }

  async deleteRound(roundId: string, playerId: string): Promise<void> {
    await this.client.del(this.key(roundId, playerId));
  }

  async deletePlayer(playerId: string): Promise<void> {
    const suffix = `:${keyPart(playerId)}`;
    const keys = await this.keys(`${this.prefix}:*${suffix}`);
    if (keys.length > 0) {
      await this.client.del(keys);
    }
  }

  async reconcile(retain: (record: TransientLocationRecord) => Promise<boolean>): Promise<number> {
    const keys = await this.keys(`${this.prefix}:*`);
    const stale: string[] = [];
    for (const key of keys) {
      const record = this.record(key);
      if (record === null || !(await retain(record))) stale.push(key);
    }
    if (stale.length > 0) await this.client.del(stale);
    return stale.length;
  }
}
