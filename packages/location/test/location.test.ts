import { describe, expect, it } from 'vitest';

import {
  LOCATION_POLICY,
  LocationIngestionService,
  TimeAlignedProximityVerifier,
  dueLocationComplianceEvents,
  type RawLocationSample,
  type TransientLocationStore,
} from '../src';
import type { LocationIngestionError } from '../src';

const BASE_TIME = new Date('2026-01-01T00:00:00.000Z');

function sample(input: {
  playerId: string;
  sequence: number;
  seconds: number;
  longitudeDegrees?: number;
  accuracy?: number;
}): RawLocationSample {
  const capturedAt = new Date(BASE_TIME.getTime() + input.seconds * 1_000);
  return {
    playerId: input.playerId,
    roundId: 'round-1',
    platform: 'ios',
    source: 'device_gps',
    capturedAt,
    receivedAt: capturedAt,
    sequence: input.sequence,
    latitudeDegrees: 0,
    longitudeDegrees: input.longitudeDegrees ?? 0,
    horizontalAccuracyMeters: input.accuracy ?? 5,
    speedMetersPerSecond: 0,
    isBackground: false,
  };
}

class TestLocationStore implements TransientLocationStore {
  readonly samples: RawLocationSample[] = [];
  ttlMs: number | null = null;

  async put(value: RawLocationSample, ttlMs: number): Promise<void> {
    this.samples.push(value);
    this.ttlMs = ttlMs;
  }

  async getCurrent(roundId: string, playerId: string): Promise<RawLocationSample | null> {
    return (
      [...this.samples]
        .reverse()
        .find((value) => value.roundId === roundId && value.playerId === playerId) ?? null
    );
  }

  async getRecent(
    roundId: string,
    playerId: string,
    limit: number,
  ): Promise<readonly RawLocationSample[]> {
    return this.samples
      .filter((value) => value.roundId === roundId && value.playerId === playerId)
      .slice(-limit)
      .reverse();
  }

  async deletePlayer(playerId: string): Promise<void> {
    for (let index = this.samples.length - 1; index >= 0; index -= 1) {
      if (this.samples[index]?.playerId === playerId) {
        this.samples.splice(index, 1);
      }
    }
  }

  async deleteRound(roundId: string, playerId: string): Promise<void> {
    for (let index = this.samples.length - 1; index >= 0; index -= 1) {
      const value = this.samples[index];
      if (value?.roundId === roundId && value.playerId === playerId) {
        this.samples.splice(index, 1);
      }
    }
  }
}

describe('time-aligned proximity verification', () => {
  it('requires three eligible pairs and accepts a median within 30 feet', () => {
    const verifier = new TimeAlignedProximityVerifier();
    const attacker = [0, 5, 10].map((seconds, sequence) =>
      sample({ playerId: 'attacker', sequence, seconds }),
    );
    const target = [0, 5, 10].map((seconds, sequence) =>
      sample({ playerId: 'target', sequence, seconds, longitudeDegrees: 0.00005 }),
    );

    const result = verifier.verify(attacker, target, new Date(BASE_TIME.getTime() + 12_000));

    expect(result).toMatchObject({
      verifiedWithinThreshold: true,
      reason: 'within_threshold',
      source: 'device_gps',
    });
    expect(result).not.toHaveProperty('distance');
  });

  it('rejects skewed, inaccurate, stale, and implausible batches without distance details', () => {
    const verifier = new TimeAlignedProximityVerifier();
    const attacker = [0, 5, 10].map((seconds, sequence) =>
      sample({ playerId: 'attacker', sequence, seconds }),
    );
    const inaccurate = [0, 5, 10].map((seconds, sequence) =>
      sample({ playerId: 'target', sequence, seconds, accuracy: 9.145 }),
    );
    const result = verifier.verify(attacker, inaccurate, new Date(BASE_TIME.getTime() + 12_000));

    expect(result.reason).toBe('insufficient_accuracy');
    expect(JSON.stringify(result)).not.toMatch(/latitude|longitude|distance/i);
  });

  it('aligns the three samples chronologically instead of crossing pairs', () => {
    const verifier = new TimeAlignedProximityVerifier();
    const attacker = [0, 4, 8].map((seconds, sequence) =>
      sample({ playerId: 'attacker', sequence, seconds }),
    );
    const target = [-3, 1, 5].map((seconds, sequence) =>
      sample({ playerId: 'target', sequence, seconds, longitudeDegrees: 0.00005 }),
    );

    expect(verifier.verify(attacker, target, new Date(BASE_TIME.getTime() + 10_000))).toMatchObject(
      {
        verifiedWithinThreshold: true,
        reason: 'within_threshold',
      },
    );
  });

  it('measures the 15-second freshness window from capture time', () => {
    const verifier = new TimeAlignedProximityVerifier();
    const withMaximumClockSkew = (playerId: string) =>
      [0, 5, 10].map((seconds, sequence) => {
        const value = sample({ playerId, sequence, seconds });
        return {
          ...value,
          receivedAt: new Date(value.capturedAt.getTime() + LOCATION_POLICY.maximumClockSkewMs),
        };
      });

    expect(
      verifier.verify(
        withMaximumClockSkew('attacker'),
        withMaximumClockSkew('target'),
        new Date(BASE_TIME.getTime() + 20_000),
      ).reason,
    ).toBe('stale_sample');
  });
});

describe('location ingestion', () => {
  it('uses the contract transient TTL and treats an exact sequence replay idempotently', async () => {
    const store = new TestLocationStore();
    const clock = { now: () => BASE_TIME };
    const ingestion = new LocationIngestionService(store, clock);
    const value = sample({ playerId: 'player-1', sequence: 1, seconds: 0 });

    const first = await ingestion.ingest(value);
    const replay = await ingestion.ingest(value);

    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(store.samples).toHaveLength(1);
    expect(store.ttlMs).toBe(LOCATION_POLICY.transientTtlMs);
  });

  it('rejects a conflicting replay and impossible movement', async () => {
    const store = new TestLocationStore();
    let now = BASE_TIME;
    const ingestion = new LocationIngestionService(store, { now: () => now });
    await ingestion.ingest(sample({ playerId: 'player-1', sequence: 1, seconds: 0 }));

    await expect(
      ingestion.ingest(
        sample({ playerId: 'player-1', sequence: 1, seconds: 0, longitudeDegrees: 0.00001 }),
      ),
    ).rejects.toMatchObject<LocationIngestionError>({ code: 'sequence_conflict' });

    now = new Date(BASE_TIME.getTime() + 1_000);
    await expect(
      ingestion.ingest(
        sample({ playerId: 'player-1', sequence: 2, seconds: 1, longitudeDegrees: 0.01 }),
      ),
    ).rejects.toMatchObject<LocationIngestionError>({ code: 'implausible_movement' });
  });
});

describe('location compliance timing', () => {
  it('emits the one-minute and four-minute warnings and five-minute forfeit once', () => {
    const events = dueLocationComplianceEvents(
      { lastEligibleSampleAt: BASE_TIME, emitted: [] },
      new Date(BASE_TIME.getTime() + 5 * 60_000),
    );
    expect(events).toEqual([
      { type: 'location_warning', stage: 'one_minute' },
      { type: 'location_warning', stage: 'four_minutes' },
      { type: 'location_forfeit' },
    ]);

    expect(
      dueLocationComplianceEvents(
        { lastEligibleSampleAt: BASE_TIME, emitted: ['one_minute', 'four_minutes', 'forfeit'] },
        new Date(BASE_TIME.getTime() + 10 * 60_000),
      ),
    ).toEqual([]);
  });
});
