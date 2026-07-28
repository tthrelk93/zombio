import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiClient } from '../src/api';
import { SessionStore } from '../src/auth/session-store';
import type { SecureStoragePort } from '../src/platform/ports';

vi.mock('../src/config', () => ({
  resolveApiUrl(path: string, baseUrl: string) {
    const normalizedBase = baseUrl.replace(/\/$/, '');
    return `${normalizedBase}${path.slice('/api/v1'.length)}`;
  },
}));

const ROUND_ID = '00000001-0000-4000-8000-000000000001';
const PLAYER_ID = '00000001-0000-4000-8000-000000000002';

function memorySecureStorage(): SecureStoragePort {
  const values = new Map<string, string>();
  return {
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async removeItem(key) {
      values.delete(key);
    },
  };
}

async function authenticatedClient(responsePayloads: readonly unknown[]) {
  const sessions = new SessionStore(memorySecureStorage());
  await sessions.writeTokens({
    accessToken: 'access-token-with-enough-characters',
    accessExpiresAt: '2099-01-01T00:00:00.000Z',
    refreshToken: 'refresh-token-with-enough-characters',
    refreshExpiresAt: '2099-02-01T00:00:00.000Z',
  });
  const requests: { readonly body: unknown; readonly method: string; readonly url: string }[] = [];
  const pendingResponses = [...responsePayloads];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        body: init?.body ? JSON.parse(String(init.body)) : null,
        method: init?.method ?? 'GET',
        url: String(input),
      });
      return new Response(JSON.stringify(pendingResponses.shift()), {
        headers: { 'Content-Type': 'application/json' },
        status: 200,
      });
    }),
  );
  return { api: new ApiClient(sessions, 'https://example.test/api/v1'), requests };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sealed player mutations', () => {
  it('exchanges date of birth for the account eligibility token', async () => {
    const { api, requests } = await authenticatedClient([
      {
        adultEligibilityToken: 'adult-eligibility-token-0001',
        expiresAt: '2026-01-01T00:10:00.000Z',
      },
      {
        id: PLAYER_ID,
        email: 'player@example.test',
        displayName: 'Player',
        status: 'active',
        adultEligibility: 'eligible',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const proof = await api.createAdultEligibilityProof('2000-01-01');
    await api.createAccount({
      adultEligibilityToken: proof.adultEligibilityToken,
      displayName: 'Player',
      email: 'player@example.test',
      password: 'correct horse battery staple',
      legalAcceptance: {
        acceptedAt: '2026-01-01T00:00:00.000Z',
        termsVersion: 'terms-2026-07',
        privacyVersion: 'privacy-2026-07',
      },
      locationConsent: null,
    });

    expect(requests).toMatchObject([
      {
        body: { dateOfBirth: '2000-01-01' },
        method: 'POST',
        url: 'https://example.test/api/v1/adult-eligibility-proofs',
      },
      {
        body: {
          adultEligibilityToken: 'adult-eligibility-token-0001',
          displayName: 'Player',
          email: 'player@example.test',
          legalAcceptance: {
            acceptedAt: '2026-01-01T00:00:00.000Z',
            privacyVersion: 'privacy-2026-07',
            termsVersion: 'terms-2026-07',
          },
          locationConsent: null,
        },
        method: 'POST',
        url: 'https://example.test/api/v1/accounts',
      },
    ]);
    expect(requests[1]?.body).not.toHaveProperty('dateOfBirth');
    expect(requests[1]?.body).not.toHaveProperty('consent');
  });

  it('uses the adult eligibility, forfeit, consent withdrawal, and safety block contracts', async () => {
    const { api, requests } = await authenticatedClient([
      {
        status: 'eligible',
        policyVersion: '2026-01',
        recordedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        roundId: ROUND_ID,
        playerId: PLAYER_ID,
        reason: 'player_request',
        forfeitedAt: '2026-01-01T00:01:00.000Z',
      },
      { status: 'accepted', recordedAt: '2026-01-01T00:01:30.000Z' },
      { consent: 'location_processing', withdrawnAt: '2026-01-01T00:02:00.000Z' },
      {
        blockId: '00000001-0000-4000-8000-000000000003',
        blockerPlayerId: PLAYER_ID,
        blockedPlayerId: '00000001-0000-4000-8000-000000000004',
        createdAt: '2026-01-01T00:03:00.000Z',
      },
    ]);

    await api.setAdultEligibility({
      isAdult: true,
      policyVersion: '2026-01',
      attestedAt: '2026-01-01T00:00:00.000Z',
    });
    await api.forfeitRound(ROUND_ID, {
      reason: 'player_request',
      idempotencyKey: 'forfeit-request-0001',
    });
    await api.setLocationConsent({
      acceptedAt: '2026-01-01T00:01:30.000Z',
      privacyVersion: 'privacy-2026-07',
      idempotencyKey: 'location-consent-0001',
    });
    await api.withdrawConsent({
      consent: 'location_processing',
      idempotencyKey: 'withdraw-consent-0001',
    });
    await api.createSafetyBlock({
      blockedPlayerId: '00000001-0000-4000-8000-000000000004',
      idempotencyKey: 'safety-block-0001',
    });

    expect(requests.map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: 'https://example.test/api/v1/me/adult-eligibility' },
      { method: 'POST', url: `https://example.test/api/v1/rounds/${ROUND_ID}/forfeits` },
      { method: 'PUT', url: 'https://example.test/api/v1/me/location-consent' },
      { method: 'POST', url: 'https://example.test/api/v1/me/consent-withdrawals' },
      { method: 'POST', url: 'https://example.test/api/v1/safety/blocks' },
    ]);
  });

  it('preserves an invite code in the join request body', async () => {
    const { api, requests } = await authenticatedClient([
      {
        roundId: ROUND_ID,
        playerId: PLAYER_ID,
        state: 'survivor',
        joinedAt: '2026-01-01T00:00:00.000Z',
        immunityEndsAt: null,
        incubationEndsAt: null,
        infectionAttemptId: null,
        revision: 1,
      },
    ]);

    await api.joinRound(ROUND_ID, {
      idempotencyKey: 'join-round-request-0001',
      inviteCode: 'private-invite-code-0001',
    });

    expect(requests[0]?.body).toEqual({
      idempotencyKey: 'join-round-request-0001',
      inviteCode: 'private-invite-code-0001',
    });
  });
});
