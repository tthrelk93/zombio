import { describe, expect, it, vi } from 'vitest';

import { ManualClock } from '@zombio/test-support';

import type { SessionPrincipal } from '../auth/service';
import { RoundJoinPolicy, RoundService, type RoundStore } from './service';

const ACCOUNT_ID = '00000001-0000-4000-8000-000000000001';
const PLAYER_ID = '00000001-0000-4000-8000-000000000002';
const ROUND_ID = '00000001-0000-4000-8000-000000000003';
const PARTICIPANT = {
  immunityEndsAt: null,
  incubationEndsAt: null,
  infectionAttemptId: null,
  joinedAt: '2026-01-01T00:00:00.000Z',
  playerId: PLAYER_ID,
  revision: 0,
  roundId: ROUND_ID,
  state: 'survivor',
} as const;
const PRINCIPAL: SessionPrincipal = {
  accountId: ACCOUNT_ID,
  accountStatus: 'active',
  adultEligible: true,
  currentConsent: true,
  playerId: PLAYER_ID,
  sessionId: '00000001-0000-4000-8000-000000000004',
};

function roundStore(): RoundStore {
  return {
    createRoundInvite: vi.fn(async (input) => ({
      invite: {
        createdAt: input.now.toISOString(),
        expiresAt: input.expiresAt.toISOString(),
        inviteePlayerId: input.inviteePlayerId,
        inviteId: input.inviteId,
        roundId: input.roundId,
      },
      kind: 'created' as const,
    })),
    forfeitRound: vi.fn(async (input) => ({
      forfeit: {
        forfeitedAt: input.now.toISOString(),
        playerId: input.playerId,
        reason: input.reason,
        roundId: input.roundId,
      },
      kind: 'forfeited' as const,
    })),
    getRoundState: vi.fn(async () => null),
    joinRound: vi.fn(async () => ({ kind: 'joined' as const, participant: PARTICIPANT })),
    listRounds: vi.fn(async () => ({ page: { nextCursor: null }, rounds: [] })),
    startScheduledRound: vi.fn(async () => ({
      eligibleParticipantCount: 1,
      kind: 'canceled' as const,
      roundId: ROUND_ID,
    })),
  };
}

describe('RoundService', () => {
  it('passes the body invite code to the durable invite lookup for the authenticated player', async () => {
    const store = roundStore();
    const service = new RoundService(
      { clock: new ManualClock(), store },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );

    await service.joinRound(
      ROUND_ID,
      PRINCIPAL,
      { idempotencyKey: 'idempotency-key-0001', inviteCode: 'round-invite-code-0001' },
      'join-request',
    );

    const stored = vi.mocked(store.joinRound).mock.calls[0]?.[0];
    expect(stored).toMatchObject({
      accountId: ACCOUNT_ID,
      inviteCode: 'round-invite-code-0001',
      playerId: PLAYER_ID,
      roundId: ROUND_ID,
    });
  });

  it('creates a player-bound invite using the contract idempotency key', async () => {
    const store = roundStore();
    const service = new RoundService(
      { clock: new ManualClock(), store },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );

    const invite = await service.createInvite(
      ROUND_ID,
      PRINCIPAL,
      {
        expiresAt: '2026-01-02T00:00:00.000Z',
        idempotencyKey: 'idempotency-key-0002',
        inviteePlayerId: '00000001-0000-4000-8000-000000000005',
      },
      'invite-request',
    );

    const stored = vi.mocked(store.createRoundInvite).mock.calls[0]?.[0];
    expect(stored).toMatchObject({
      creatorAccountId: ACCOUNT_ID,
      idempotencyKey: 'idempotency-key-0002',
      inviteePlayerId: '00000001-0000-4000-8000-000000000005',
    });
    expect(invite.inviteId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('records a forfeit against the authenticated participant', async () => {
    const store = roundStore();
    const deleteRound = vi.fn(async () => undefined);
    const service = new RoundService(
      { clock: new ManualClock(), locationStops: { deleteRound }, store },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );

    await expect(
      service.forfeitRound(
        ROUND_ID,
        PRINCIPAL,
        { idempotencyKey: 'idempotency-key-0003', reason: 'safety' },
        'forfeit-request',
      ),
    ).resolves.toMatchObject({ playerId: PLAYER_ID, reason: 'safety', roundId: ROUND_ID });
    expect(store.forfeitRound).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: ACCOUNT_ID, playerId: PLAYER_ID }),
    );
    expect(deleteRound).toHaveBeenCalledWith(ROUND_ID, PLAYER_ID);
  });

  it('surfaces the transactional insufficient-player cancellation', async () => {
    const store = roundStore();
    const service = new RoundService(
      { clock: new ManualClock(), store },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );

    await expect(service.startScheduledRound(ROUND_ID, 'start-request')).resolves.toEqual({
      eligibleParticipantCount: 1,
      kind: 'canceled',
      roundId: ROUND_ID,
    });
  });
});

describe('RoundJoinPolicy', () => {
  it('requires an active adult account, current consent, a scheduled future round, and an invite', () => {
    const policy = new RoundJoinPolicy();
    const eligible = {
      accountStatus: 'active',
      adultEligible: true,
      currentConsent: true,
      inviteValid: true,
      roundStatus: 'scheduled',
      startsAt: new Date('2026-01-01T00:01:00.000Z'),
    } as const;
    const now = new Date('2026-01-01T00:00:00.000Z');

    expect(policy.evaluate(eligible, now)).toBeNull();
    expect(policy.evaluate({ ...eligible, adultEligible: false }, now)).toBe(
      'eligibility-required',
    );
    expect(policy.evaluate({ ...eligible, currentConsent: false }, now)).toBe('consent-required');
    expect(policy.evaluate({ ...eligible, inviteValid: false }, now)).toBe('invite-invalid');
    expect(policy.evaluate({ ...eligible, startsAt: now }, now)).toBe('not-joinable');
  });
});
