import { describe, expect, it } from 'vitest';

import { ManualClock } from '@zombio/test-support';

import { AdministratorAccess, FixedWindowAdministratorRateLimiter } from './access';
import { redactSensitiveText } from './service';
import type { AuthenticatedSessionPrincipal } from './types';

const ACCOUNT_ID = '10000000-0000-4000-8000-000000000001';
const PLAYER_ID = '20000000-0000-4000-8000-000000000001';
const PRINCIPAL: AuthenticatedSessionPrincipal = {
  accountId: ACCOUNT_ID,
  accountStatus: 'active',
  adultEligible: true,
  currentConsent: true,
  playerId: PLAYER_ID,
  sessionId: '30000000-0000-4000-8000-000000000001',
};

function access(administratorAccountIds: readonly string[], limit = 10): AdministratorAccess {
  return new AdministratorAccess(
    {
      clock: new ManualClock(new Date('2026-07-27T20:00:00.000Z')),
      limiter: new FixedWindowAdministratorRateLimiter(limit, 60_000),
      store: {
        findAdministratorIdentity: async (accountId) => ({
          id: accountId,
          email: 'administrator@example.test',
          displayName: 'Administrator',
          role: 'administrator',
        }),
      },
    },
    administratorAccountIds,
  );
}

describe('AdministratorAccess', () => {
  it('requires an authenticated principal to also be on the explicit administrator allowlist', async () => {
    await expect(access([]).authorize(PRINCIPAL, 'rounds.list')).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
      statusCode: 403,
    });
    await expect(access([ACCOUNT_ID]).authorize(PRINCIPAL, 'rounds.list')).resolves.toMatchObject({
      accountId: ACCOUNT_ID,
      playerId: PLAYER_ID,
      identity: { role: 'administrator' },
    });
  });

  it('rate limits each administrator action', async () => {
    const administratorAccess = access([ACCOUNT_ID], 1);
    await administratorAccess.authorize(PRINCIPAL, 'audit.list');
    await expect(administratorAccess.authorize(PRINCIPAL, 'audit.list')).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      statusCode: 429,
    });
  });
});

describe('admin redaction', () => {
  it('removes coordinate pairs and labeled coordinates before admin output or audit storage', () => {
    expect(redactSensitiveText('seen at 37.7749,-122.4194 latitude=37.7749')).toBe(
      'seen at [location redacted] [location redacted]',
    );
  });
});
