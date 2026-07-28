import { describe, expect, it } from 'vitest';

import { serverContractCanary } from './consumer';

describe('office-pilot server contract', () => {
  it('locks final-stand, runtime configuration, and separated consent inputs', () => {
    expect(serverContractCanary.finalStandDurationMs).toBe(30 * 60_000);
    expect(serverContractCanary.runtimeConfigurationPath).toBe('/api/v1/runtime-configuration');
    expect(
      serverContractCanary.account.parse({
        adultEligibilityToken: 'adult-eligibility-token-0001',
        displayName: 'Player One',
        email: 'player@example.com',
        legalAcceptance: {
          acceptedAt: '2026-01-01T00:00:00.000Z',
          privacyVersion: 'privacy-2026-01',
          termsVersion: 'terms-2026-01',
        },
        locationConsent: null,
        password: 'correct horse battery staple',
      }).locationConsent,
    ).toBeNull();
    expect(
      serverContractCanary.outcome.parse({
        endedAt: '2026-01-01T00:30:00.000Z',
        reason: 'final_stand',
        roundId: '00000001-0000-4000-8000-000000000001',
        winnerPlayerId: '00000001-0000-4000-8000-000000000002',
        winningSide: 'humans',
      }).winningSide,
    ).toBe('humans');
  });
});
