import { describe, expect, it, vi } from 'vitest';

import { ManualClock } from '@zombio/test-support';

import type { ApiModuleError } from '../auth/errors';
import type { PasswordHasher } from '../auth/password';
import {
  AccountService,
  type AccountStore,
  type AdultEligibilityVerifier,
  type PushTokenProtector,
} from './service';

const ACCOUNT = {
  adultEligibility: 'eligible',
  createdAt: '2026-01-01T00:00:00.000Z',
  displayName: 'Morgan',
  email: 'morgan@example.com',
  id: '00000001-0000-4000-8000-000000000001',
  status: 'active',
} as const;

function accountStore(createAccount: AccountStore['createAccount']): AccountStore {
  return {
    createAccount,
    getAccount: vi.fn(async () => ACCOUNT),
    registerDevice: vi.fn(async (input) => ({
      kind: 'registered' as const,
      registration: {
        deviceId: input.deviceId,
        platform: input.platform,
        registeredAt: input.now.toISOString(),
      },
    })),
    requestAccountDeletion: vi.fn(async (input) => ({
      effectiveAt: input.effectiveAt,
      requestedAt: input.now,
    })),
    updateDisplayName: vi.fn(async (_accountId, displayName) => ({
      ...ACCOUNT,
      displayName,
    })),
    withdrawConsent: vi.fn(async (input) => ({
      consent: input.consent,
      kind: 'withdrawn' as const,
      withdrawnAt: input.now,
    })),
  };
}

describe('AccountService', () => {
  it('persists only an adult decision and policy version, not the evidence payload', async () => {
    let persisted: Parameters<AccountStore['createAccount']>[0] | undefined;
    const store = accountStore(async (input) => {
      persisted = input;
      return { account: ACCOUNT, kind: 'created' };
    });
    const eligibility: AdultEligibilityVerifier = {
      verify: vi.fn(async () => ({
        attestedAt: new Date('2026-01-01T00:00:00.000Z'),
        eligible: true,
        policyVersion: 'adult-v2',
      })),
    };
    const passwords: PasswordHasher = {
      hash: vi.fn(async () => '$argon2id$test'),
      verify: vi.fn(async () => true),
    };
    const pushTokens: PushTokenProtector = {
      protect: vi.fn(() => ({ ciphertext: new Uint8Array([1]), hash: new Uint8Array(32) })),
    };
    const service = new AccountService(
      { clock: new ManualClock(), eligibility, passwords, pushTokens, store },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );
    const adultEligibilityToken = 'adult-eligibility-token-0001';

    await service.createAccount(
      {
        adultEligibilityToken,
        legalAcceptance: {
          acceptedAt: '2025-12-31T23:58:00.000Z',
          privacyVersion: 'privacy-v1',
          termsVersion: 'terms-v1',
        },
        locationConsent: { acceptedAt: '2025-12-31T23:59:00.000Z' },
        displayName: ' Morgan ',
        email: 'Morgan@Example.COM',
        password: 'correct horse battery staple',
      },
      'request-1',
    );

    expect(eligibility.verify).toHaveBeenCalledWith(
      adultEligibilityToken,
      new Date('2026-01-01T00:00:00.000Z'),
    );
    expect(persisted?.eligibility.policyVersion).toBe('adult-v2');
    expect(persisted?.email).toBe('morgan@example.com');
    expect(persisted?.displayName).toBe('Morgan');
    expect(JSON.stringify(persisted)).not.toContain(adultEligibilityToken);
    expect(JSON.stringify(persisted)).not.toContain('dateOfBirth');
  });

  it('rejects stale consent before hashing or persistence', async () => {
    const createAccount = vi.fn<AccountStore['createAccount']>();
    const passwords: PasswordHasher = {
      hash: vi.fn(async () => '$argon2id$test'),
      verify: vi.fn(async () => true),
    };
    const service = new AccountService(
      {
        clock: new ManualClock(),
        eligibility: {
          verify: vi.fn(async () => ({
            attestedAt: new Date('2026-01-01T00:00:00.000Z'),
            eligible: true,
            policyVersion: 'adult-v1',
          })),
        },
        passwords,
        pushTokens: { protect: () => ({ ciphertext: new Uint8Array(), hash: new Uint8Array(32) }) },
        store: accountStore(createAccount),
      },
      { consent: { privacyVersion: 'privacy-v2', termsVersion: 'terms-v2' } },
    );

    await expect(
      service.createAccount(
        {
          adultEligibilityToken: 'adult-eligibility-token-0002',
          legalAcceptance: {
            acceptedAt: '2025-12-31T23:58:00.000Z',
            privacyVersion: 'privacy-v1',
            termsVersion: 'terms-v1',
          },
          locationConsent: null,
          displayName: 'Morgan',
          email: 'morgan@example.com',
          password: 'correct horse battery staple',
        },
        'request-2',
      ),
    ).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' } satisfies Partial<ApiModuleError>);
    expect(passwords.hash).not.toHaveBeenCalled();
    expect(createAccount).not.toHaveBeenCalled();
  });

  it('returns the store receipt for repeated deletion requests', async () => {
    const requestedAt = new Date('2026-01-01T00:00:00.000Z');
    const effectiveAt = new Date('2026-01-08T00:00:00.000Z');
    const requestAccountDeletion = vi.fn(async () => ({ effectiveAt, requestedAt }));
    const store = accountStore(async () => ({ account: ACCOUNT, kind: 'created' }));
    store.requestAccountDeletion = requestAccountDeletion;
    const deleteAccount = vi.fn(async () => undefined);
    const service = new AccountService(
      {
        clock: new ManualClock(),
        eligibility: {
          verify: async () => ({
            attestedAt: new Date('2026-01-01T00:00:00.000Z'),
            eligible: true,
            policyVersion: 'adult-v1',
          }),
        },
        passwords: { hash: async () => 'hash', verify: async () => true },
        pushTokens: { protect: () => ({ ciphertext: new Uint8Array(), hash: new Uint8Array(32) }) },
        store,
        locationStops: { deleteAccount },
      },
      {
        consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' },
        deletionDelayMs: 7 * 24 * 60 * 60_000,
      },
    );

    const first = await service.requestDeletion(ACCOUNT.id, 'delete-request');
    const second = await service.requestDeletion(ACCOUNT.id, 'delete-request');

    expect(first).toEqual(second);
    expect(first).toEqual({
      effectiveAt: '2026-01-08T00:00:00.000Z',
      requestedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(deleteAccount).toHaveBeenCalledTimes(2);
  });

  it('deletes account-wide locations for every consent withdrawal kind', async () => {
    const deleteAccount = vi.fn(async () => undefined);
    const service = new AccountService(
      {
        clock: new ManualClock(),
        eligibility: {
          verify: async () => ({
            attestedAt: new Date('2026-01-01T00:00:00.000Z'),
            eligible: true,
            policyVersion: 'adult-v1',
          }),
        },
        locationStops: { deleteAccount },
        passwords: { hash: async () => 'hash', verify: async () => true },
        pushTokens: { protect: () => ({ ciphertext: new Uint8Array(), hash: new Uint8Array(32) }) },
        store: accountStore(async () => ({ account: ACCOUNT, kind: 'created' })),
      },
      { consent: { privacyVersion: 'privacy-v1', termsVersion: 'terms-v1' } },
    );

    for (const consent of ['location_processing', 'privacy', 'terms'] as const) {
      await service.withdrawConsent(
        ACCOUNT.id,
        { consent, idempotencyKey: `withdraw-${consent}` },
        `request-${consent}`,
      );
    }
    expect(deleteAccount.mock.calls).toEqual([[ACCOUNT.id], [ACCOUNT.id], [ACCOUNT.id]]);
  });
});
