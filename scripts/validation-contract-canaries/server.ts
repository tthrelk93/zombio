import {
  CreateAccountRequestSchema,
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
} from '@zombio/contracts';

const eligibilityRequest = PreRegistrationEligibilityProofRequestSchema.parse({
  dateOfBirth: '2000-01-01',
});
const eligibilityResponse = PreRegistrationEligibilityProofResponseSchema.parse({
  adultEligibilityToken: 'adult-eligibility-token-0001',
  expiresAt: '2026-01-01T00:10:00.000Z',
});
const accountRequest = CreateAccountRequestSchema.parse({
  email: 'player@example.com',
  password: 'correct horse battery staple',
  displayName: 'Player One',
  consent: {
    termsVersion: '2026-01',
    privacyVersion: '2026-01',
    locationProcessingAcceptedAt: '2026-01-01T00:00:00.000Z',
  },
  adultEligibilityToken: eligibilityResponse.adultEligibilityToken,
});

void eligibilityRequest;
void accountRequest;
