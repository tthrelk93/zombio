import { decodeJwt } from 'jose';
import { describe, expect, it } from 'vitest';

import { ManualClock } from '@zombio/test-support';

import { AdultEligibilityProofService } from './eligibility';

const SIGNING_KEY = new Uint8Array(32).fill(9);

function proofService(
  clock = new ManualClock(),
  policyVersion = 'adult-v3',
): AdultEligibilityProofService {
  return new AdultEligibilityProofService(SIGNING_KEY, clock, {
    lifetimeMs: 60_000,
    policyVersion,
  });
}

const ADULT_INPUT = {
  attestedAt: '2026-01-01T00:00:00.000Z',
  dateOfBirth: '2000-06-15',
  isAdult: true,
  policyVersion: 'adult-v3',
} as const;

describe('AdultEligibilityProofService', () => {
  it('issues a short-lived proof without retaining the birth date and consumes it once', async () => {
    const service = proofService();
    const proof = await service.issue({ dateOfBirth: ADULT_INPUT.dateOfBirth });

    expect(proof.token).not.toContain(ADULT_INPUT.dateOfBirth);
    expect(JSON.stringify(decodeJwt(proof.token))).not.toContain(ADULT_INPUT.dateOfBirth);
    await expect(
      service.verify(proof.token, new Date('2026-01-01T00:00:30.000Z')),
    ).resolves.toEqual({
      attestedAt: new Date('2026-01-01T00:00:00.000Z'),
      eligible: true,
      policyVersion: 'adult-v3',
    });
    await expect(
      service.verify(proof.token, new Date('2026-01-01T00:00:31.000Z')),
    ).rejects.toMatchObject({ code: 'ADULT_ELIGIBILITY_REQUIRED' });
  });

  it('rejects under-18 and contradictory attestations', async () => {
    const service = proofService();

    await expect(
      service.issue({ ...ADULT_INPUT, dateOfBirth: '2010-01-01' }),
    ).rejects.toMatchObject({ code: 'ADULT_ELIGIBILITY_REQUIRED' });
    await expect(service.issue({ ...ADULT_INPUT, isAdult: false })).rejects.toMatchObject({
      code: 'ADULT_ELIGIBILITY_REQUIRED',
    });
  });

  it('rejects malformed and expired evidence', async () => {
    const clock = new ManualClock();
    const service = proofService(clock);
    const proof = await service.issue(ADULT_INPUT);

    await expect(service.verify('malformed', clock.now())).rejects.toMatchObject({
      code: 'ADULT_ELIGIBILITY_REQUIRED',
    });
    clock.advanceBy(61_000);
    await expect(service.verify(proof.token, clock.now())).rejects.toMatchObject({
      code: 'ADULT_ELIGIBILITY_REQUIRED',
    });
  });

  it('rejects evidence issued for a mismatched policy', async () => {
    const proof = await proofService().issue({ dateOfBirth: ADULT_INPUT.dateOfBirth });

    await expect(
      proofService(new ManualClock(), 'adult-v4').verify(
        proof.token,
        new Date('2026-01-01T00:00:30.000Z'),
      ),
    ).rejects.toMatchObject({ code: 'ADULT_ELIGIBILITY_REQUIRED' });
  });

  it('does not allow proof lifetimes longer than ten minutes', () => {
    expect(
      () =>
        new AdultEligibilityProofService(SIGNING_KEY, new ManualClock(), {
          lifetimeMs: 600_001,
          policyVersion: 'adult-v3',
        }),
    ).toThrow(/ten minutes/);
  });
});
