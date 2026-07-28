import { describe, expect, it, vi } from 'vitest';

import { ManualClock } from '@zombio/test-support';

import { Argon2idPasswordHasher, type PasswordHasher } from './password';
import { AuthService, type AuthStore } from './service';
import { AccessTokenSigner, RefreshTokenCodec } from './tokens';

const ACCOUNT_ID = '00000001-0000-4000-8000-000000000001';
const PLAYER_ID = '00000001-0000-4000-8000-000000000002';
const DEVICE_ID = '00000001-0000-4000-8000-000000000003';
const SESSION_ID = '00000001-0000-4000-8000-000000000004';
const NEXT_SESSION_ID = '00000001-0000-4000-8000-000000000005';

function authStore(): AuthStore {
  return {
    createSession: vi.fn(async () => ({
      accountId: ACCOUNT_ID,
      deviceId: DEVICE_ID,
      playerId: PLAYER_ID,
      sessionId: SESSION_ID,
    })),
    findCredentialByEmail: vi.fn(async () => ({
      accountId: ACCOUNT_ID,
      accountStatus: 'active' as const,
      adultEligible: true,
      currentConsent: true,
      passwordHash: 'stored-password-hash',
      playerId: PLAYER_ID,
    })),
    getSessionPrincipal: vi.fn(async () => ({
      accountId: ACCOUNT_ID,
      accountStatus: 'active' as const,
      adultEligible: true,
      currentConsent: true,
      playerId: PLAYER_ID,
      sessionId: SESSION_ID,
    })),
    recordLoginRejected: vi.fn(async () => undefined),
    revokeSession: vi.fn(async () => undefined),
    rotateRefreshSession: vi.fn(async () => ({
      kind: 'rotated' as const,
      session: {
        accountId: ACCOUNT_ID,
        deviceId: DEVICE_ID,
        playerId: PLAYER_ID,
        sessionId: NEXT_SESSION_ID,
      },
    })),
  };
}

describe('Argon2idPasswordHasher', () => {
  it('creates Argon2id hashes and verifies them', async () => {
    const hasher = new Argon2idPasswordHasher({ memoryCostKiB: 4096, timeCost: 1 });
    const encoded = await hasher.hash('correct horse battery staple');

    expect(encoded).toMatch(/^\$argon2id\$/);
    await expect(hasher.verify(encoded, 'correct horse battery staple')).resolves.toBe(true);
    await expect(hasher.verify(encoded, 'wrong password')).resolves.toBe(false);
  });
});

describe('AuthService', () => {
  it('issues short-lived access tokens and rotates refresh tokens', async () => {
    const clock = new ManualClock();
    const store = authStore();
    const passwords: PasswordHasher = {
      hash: vi.fn(async () => 'unused'),
      verify: vi.fn(async () => true),
    };
    const service = new AuthService(
      {
        accessTokens: new AccessTokenSigner(new Uint8Array(32).fill(7), clock),
        clock,
        passwords,
        refreshTokens: new RefreshTokenCodec(),
        store,
      },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );

    const initial = await service.createSession(
      { deviceId: DEVICE_ID, email: 'Player@Example.com', password: 'password' },
      'login-request',
    );
    const refreshed = await service.refreshSession(
      { refreshToken: initial.refreshToken },
      'refresh-request',
    );

    expect(initial.accessExpiresAt).toBe('2026-01-01T00:15:00.000Z');
    expect(initial.refreshToken).not.toBe(refreshed.refreshToken);
    expect(store.findCredentialByEmail).toHaveBeenCalledWith('player@example.com', {
      privacyVersion: 'privacy-v1',
      termsVersion: 'terms-v1',
    });
    expect(store.rotateRefreshSession).toHaveBeenCalledOnce();
    const rotation = vi.mocked(store.rotateRefreshSession).mock.calls[0]?.[0];
    expect(rotation?.currentTokenHash).toHaveLength(32);
    expect(rotation?.nextTokenHash).toHaveLength(32);
    expect(
      Buffer.from(rotation?.currentTokenHash ?? []).equals(
        Buffer.from(rotation?.nextTokenHash ?? []),
      ),
    ).toBe(false);
  });

  it('rejects login when adult eligibility is absent', async () => {
    const clock = new ManualClock();
    const store = authStore();
    vi.mocked(store.findCredentialByEmail).mockResolvedValue({
      accountId: ACCOUNT_ID,
      accountStatus: 'active',
      adultEligible: false,
      currentConsent: true,
      passwordHash: 'stored-password-hash',
      playerId: PLAYER_ID,
    });
    const service = new AuthService(
      {
        accessTokens: new AccessTokenSigner(new Uint8Array(32).fill(7), clock),
        clock,
        passwords: { hash: async () => 'unused', verify: async () => true },
        refreshTokens: new RefreshTokenCodec(),
        store,
      },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );

    await expect(
      service.createSession(
        { deviceId: DEVICE_ID, email: 'player@example.com', password: 'password' },
        'login-request',
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' });
    expect(store.createSession).not.toHaveBeenCalled();
  });

  it('deletes account-wide locations after logout', async () => {
    const clock = new ManualClock();
    const store = authStore();
    const deleteAccount = vi.fn(async () => undefined);
    const service = new AuthService(
      {
        accessTokens: new AccessTokenSigner(new Uint8Array(32).fill(7), clock),
        clock,
        locationStops: { deleteAccount },
        passwords: { hash: async () => 'unused', verify: async () => true },
        refreshTokens: new RefreshTokenCodec(),
        store,
      },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );
    await service.logout(
      {
        accountId: ACCOUNT_ID,
        accountStatus: 'active',
        adultEligible: true,
        currentConsent: true,
        playerId: PLAYER_ID,
        sessionId: SESSION_ID,
      },
      'logout-request',
    );

    expect(store.revokeSession).toHaveBeenCalledOnce();
    expect(deleteAccount).toHaveBeenCalledWith(ACCOUNT_ID);
  });
});
