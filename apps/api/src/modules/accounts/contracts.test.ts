import { CreateAccountRequestSchema } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

const accountRequest = {
  email: 'player@example.com',
  password: 'correct horse battery staple',
  displayName: 'Player One',
  consent: {
    termsVersion: '2026-01',
    privacyVersion: '2026-01',
    locationProcessingAcceptedAt: '2026-01-01T00:00:00.000Z',
  },
};

describe('account request contract', () => {
  it('requires an adult eligibility token and drops date of birth', () => {
    expect(CreateAccountRequestSchema.safeParse(accountRequest).success).toBe(false);

    const parsed = CreateAccountRequestSchema.parse({
      ...accountRequest,
      adultEligibilityToken: 'adult-eligibility-token-0001',
      dateOfBirth: '2000-01-01',
    });
    expect(parsed.adultEligibilityToken).toBe('adult-eligibility-token-0001');
    expect(parsed).not.toHaveProperty('dateOfBirth');
  });
});
