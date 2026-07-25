import { describe, expect, it } from 'vitest';

import {
  LOCATION_POLICY,
  LocationIngestionService,
  type RawLocationSample,
  type TransientLocationStore,
} from '@zombio/location';

import { AuthenticatedLocationIngestionService, LocationAccessError } from './index';

const NOW = new Date('2026-01-01T00:00:00.000Z');

class TestStore implements TransientLocationStore {
  current: RawLocationSample | null = null;

  async put(sample: RawLocationSample, ttlMs: number): Promise<void> {
    expect(ttlMs).toBe(LOCATION_POLICY.transientTtlMs);
    this.current = sample;
  }

  async getCurrent(): Promise<RawLocationSample | null> {
    return this.current;
  }

  async getRecent(): Promise<readonly RawLocationSample[]> {
    return this.current === null ? [] : [this.current];
  }

  async deletePlayer(): Promise<void> {
    this.current = null;
  }
}

const body = {
  capturedAt: NOW.toISOString(),
  sequence: 1,
  latitudeDegrees: 1,
  longitudeDegrees: 2,
  horizontalAccuracyMeters: 5,
  speedMetersPerSecond: 0,
  isBackground: false,
};

describe('authenticated location ingestion', () => {
  it('accepts a player own device sample and returns no precise fields', async () => {
    const store = new TestStore();
    const service = new AuthenticatedLocationIngestionService(
      new LocationIngestionService(store, { now: () => NOW }),
      {
        isActiveParticipant: async () => true,
        maySimulate: async () => false,
      },
      { now: () => NOW },
    );

    const receipt = await service.submit({
      principal: { kind: 'player', accountId: 'account-1', playerId: 'player-1', platform: 'ios' },
      roundId: 'round-1',
      subjectPlayerId: 'player-1',
      source: 'device_gps',
      body,
    });

    expect(receipt).toMatchObject({ accepted: true, sequence: 1 });
    expect(JSON.stringify(receipt)).not.toMatch(/latitude|longitude|accuracy|player/i);
  });

  it('rejects a player submitting a sample for another player', async () => {
    const store = new TestStore();
    const service = new AuthenticatedLocationIngestionService(
      new LocationIngestionService(store, { now: () => NOW }),
      {
        isActiveParticipant: async () => true,
        maySimulate: async () => false,
      },
      { now: () => NOW },
    );

    await expect(
      service.submit({
        principal: {
          kind: 'player',
          accountId: 'account-1',
          playerId: 'player-1',
          platform: 'ios',
        },
        roundId: 'round-1',
        subjectPlayerId: 'player-2',
        source: 'device_gps',
        body,
      }),
    ).rejects.toBeInstanceOf(LocationAccessError);
  });
});
