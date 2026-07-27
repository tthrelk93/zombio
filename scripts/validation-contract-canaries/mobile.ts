import {
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
} from '@zombio/contracts';

const request = PreRegistrationEligibilityProofRequestSchema.parse({
  dateOfBirth: '2000-01-01',
});
const response = PreRegistrationEligibilityProofResponseSchema.parse({
  adultEligibilityToken: 'adult-eligibility-token-0001',
  expiresAt: '2026-01-01T00:10:00.000Z',
});

void request;
void response;
