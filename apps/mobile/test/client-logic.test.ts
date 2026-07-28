import { describe, expect, it } from 'vitest';

import type { LocationSample, RoundState } from '../src/api';
import { attestAdultEligibility } from '../src/auth/adult-eligibility';
import { toPlayerClientError } from '../src/errors';
import { createUuid } from '../src/ids';
import { takeReadyBatch } from '../src/location/location-batch';
import {
  applyServerMessage,
  eligibilityFor,
  EMPTY_LIVE_ROUND,
  hasRevisionGap,
  parseInviteRoundId,
  parsePendingInviteLink,
  parseRoundInvite,
  remainingSeconds,
  roundOutcome,
} from '../src/state/game-state';

const ROUND_ID = '00000001-0000-4000-8000-000000000001';
const PLAYER_ID = '00000001-0000-4000-8000-000000000002';

function roundState(overrides: Partial<RoundState> = {}): RoundState {
  return {
    round: {
      id: ROUND_ID,
      name: 'Test round',
      status: 'active',
      startsAt: '2026-01-01T00:00:00.000Z',
      endedAt: null,
      participantCount: 2,
      survivorCount: 1,
      zombieCount: 1,
    },
    self: {
      roundId: ROUND_ID,
      playerId: PLAYER_ID,
      state: 'survivor',
      joinedAt: '2026-01-01T00:00:00.000Z',
      immunityEndsAt: null,
      incubationEndsAt: null,
      infectionAttemptId: null,
      revision: 4,
    },
    winnerPlayerId: null,
    revision: 4,
    ...overrides,
  };
}

function sample(sequence: number, seconds: number): LocationSample {
  return {
    capturedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString(),
    sequence,
    latitudeDegrees: 0,
    longitudeDegrees: 0,
    horizontalAccuracyMeters: 5,
    speedMetersPerSecond: null,
    isBackground: false,
  };
}

describe('location batching', () => {
  it('selects three ordered samples from the native ten-second collection interval', () => {
    const ready = takeReadyBatch([sample(2, 7), sample(3, 11), sample(0, 0), sample(1, 3)]);
    expect(ready?.batch.map((item) => item.sequence)).toEqual([0, 1, 2]);
    expect(ready?.remaining.map((item) => item.sequence)).toEqual([3]);
  });

  it('waits for all three samples', () => {
    expect(takeReadyBatch([sample(0, 0), sample(1, 4)])).toBeNull();
  });
});

describe('privacy-safe game state', () => {
  it('shows only a generic proximity warning and an expiring action token', () => {
    const live = applyServerMessage(
      { ...EMPTY_LIVE_ROUND, roundState: roundState() },
      {
        version: 1,
        eventId: '00000001-0000-4000-8000-000000000010',
        occurredAt: '2026-01-01T00:00:01.000Z',
        type: 'proximity.nearby',
        roundId: ROUND_ID,
        proximityToken: 'opaque-proximity-token-000001',
        threat: true,
        expiresAt: '2026-01-01T00:00:30.000Z',
      },
    );
    expect(live.threatNearby).toBe(true);
    expect(Object.keys(live)).not.toContain('distance');
    expect(Object.keys(live)).not.toContain('nearbyPlayers');
  });

  it('maps sensitive gameplay rejections to one generic message', () => {
    const error = toPlayerClientError({
      error: {
        code: 'TARGET_IMMUNE',
        message: 'sensitive server reason',
        requestId: 'request-1',
        retryable: false,
      },
    });
    expect(error.message).toBe('That action is not available now.');
    expect(error.message).not.toContain('immune');
  });
});

describe('round recovery and eligibility', () => {
  it('detects revision gaps but accepts the next event', () => {
    expect(hasRevisionGap(4, 5)).toBe(false);
    expect(hasRevisionGap(4, 6)).toBe(true);
  });

  it('derives infection and incubation countdowns without client rule guesses', () => {
    const pending = {
      ...EMPTY_LIVE_ROUND,
      roundState: roundState({
        self: {
          ...roundState().self!,
          state: 'infection_pending' as const,
          infectionAttemptId: '00000001-0000-4000-8000-000000000020',
        },
      }),
      infection: {
        attemptId: '00000001-0000-4000-8000-000000000020',
        deadline: '2026-01-01T00:01:00.000Z',
        status: 'pending' as const,
      },
    };
    expect(eligibilityFor(pending, Date.UTC(2026, 0, 1)).canReverse).toBe(true);
    expect(remainingSeconds('2026-01-01T00:01:00.000Z', Date.UTC(2026, 0, 1))).toBe(60);
  });

  it('distinguishes a winner from a round with no winner', () => {
    const completed = roundState({
      round: { ...roundState().round, status: 'completed' },
      winnerPlayerId: PLAYER_ID,
    });
    expect(roundOutcome(completed)).toBe('winner');
    expect(roundOutcome({ ...completed, winnerPlayerId: null })).toBe('no-winner');
  });
});

describe('invite and identifiers', () => {
  it('accepts only round UUIDs from direct input or invite links', () => {
    expect(parseInviteRoundId(`zombio://join/${ROUND_ID}`)).toBe(ROUND_ID);
    expect(parseInviteRoundId('zombio://join/not-a-round')).toBeNull();
    expect(parseRoundInvite(`zombio://join/${ROUND_ID}?code=private-invite-code-0001`)).toEqual({
      inviteCode: 'private-invite-code-0001',
      roundId: ROUND_ID,
    });
  });

  it('reads a general invite from a URL fragment without putting it in query parameters', () => {
    expect(
      parsePendingInviteLink('https://www.example.test/join#office-pilot-invite-code-0001'),
    ).toEqual({
      inviteCode: 'office-pilot-invite-code-0001',
      roundId: null,
    });
  });

  it('applies the final-stand server deadline without deriving a client deadline', () => {
    const live = applyServerMessage(
      { ...EMPTY_LIVE_ROUND, roundState: roundState() },
      {
        eventId: '00000001-0000-4000-8000-000000000099',
        occurredAt: '2026-01-01T00:05:00.000Z',
        type: 'round.final_stand_started',
        version: 1,
        roundId: ROUND_ID,
        survivorPlayerId: PLAYER_ID,
        finalStandStartedAt: '2026-01-01T00:05:00.000Z',
        finalStandEndsAt: '2026-01-01T00:35:00.000Z',
        safetyEndsAt: '2026-01-01T08:00:00.000Z',
        revision: 5,
      },
    );
    expect(live.finalStand?.endsAt).toBe('2026-01-01T00:35:00.000Z');
    expect(live.roundState?.round.finalStandEndsAt).toBe('2026-01-01T00:35:00.000Z');
  });

  it('creates RFC 4122-shaped identifiers for devices and idempotency inputs', () => {
    expect(createUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe('adult eligibility', () => {
  it('checks date of birth without returning or retaining it', () => {
    const attestation = attestAdultEligibility(
      '2000-07-27',
      true,
      new Date('2026-07-27T12:00:00.000Z'),
    );
    expect(attestation).toEqual({
      attestedAt: '2026-07-27T12:00:00.000Z',
      isAdult: true,
      policyVersion: '2026-01',
    });
    expect(Object.keys(attestation)).not.toContain('dateOfBirth');
  });

  it('rejects a minor or missing attestation', () => {
    const now = new Date('2026-07-27T12:00:00.000Z');
    expect(() => attestAdultEligibility('2010-01-01', true, now)).toThrow('at least 18');
    expect(() => attestAdultEligibility('2000-01-01', false, now)).toThrow('at least 18');
  });
});
