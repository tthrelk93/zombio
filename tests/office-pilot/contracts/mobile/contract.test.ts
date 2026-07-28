import { describe, expect, it } from 'vitest';

import { mobileContractCanary } from './consumer';

describe('office-pilot mobile contract', () => {
  it('carries private invites and exposes final-stand countdown state', () => {
    expect(mobileContractCanary.inviteCode.parse('general-invite-code-000001')).toBe(
      'general-invite-code-000001',
    );
    const round = mobileContractCanary.round.parse({
      endedAt: null,
      finalStandEndsAt: '2026-01-01T00:30:00.000Z',
      finalStandStartedAt: '2026-01-01T00:00:00.000Z',
      id: '00000001-0000-4000-8000-000000000001',
      name: 'Office round',
      participantCount: 3,
      safetyEndsAt: '2026-01-01T08:00:00.000Z',
      startsAt: '2026-01-01T00:00:00.000Z',
      status: 'active',
      survivorCount: 1,
      winningSide: null,
      zombieCount: 2,
    });
    expect(round.finalStandEndsAt).toBe('2026-01-01T00:30:00.000Z');
  });
});
