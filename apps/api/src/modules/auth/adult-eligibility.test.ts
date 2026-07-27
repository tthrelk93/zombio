import {
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
} from '@zombio/contracts';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import {
  ADULT_ELIGIBILITY_PROOF_TTL_MS,
  registerAdultEligibilityProofRoute,
} from './adult-eligibility';

describe('pre-registration adult eligibility route', () => {
  it('requires date of birth in the request schema', () => {
    expect(PreRegistrationEligibilityProofRequestSchema.safeParse({}).success).toBe(false);
  });

  it('returns an unauthenticated short-lived proof without date of birth', async () => {
    const issuedAt = new Date('2026-01-01T00:00:00.000Z');
    const app = Fastify();
    registerAdultEligibilityProofRoute(app, {
      createToken: () => 'adult-eligibility-token-0001',
      now: () => issuedAt,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/adult-eligibility-proofs',
      payload: { dateOfBirth: '2000-01-01' },
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    const proof = PreRegistrationEligibilityProofResponseSchema.parse(response.json());
    expect(proof.adultEligibilityToken).toBe('adult-eligibility-token-0001');
    expect(proof).not.toHaveProperty('dateOfBirth');
    expect(new Date(proof.expiresAt).getTime() - issuedAt.getTime()).toBe(
      ADULT_ELIGIBILITY_PROOF_TTL_MS,
    );
    expect(new Date(proof.expiresAt).getTime() - issuedAt.getTime()).toBeLessThanOrEqual(600_000);
  });
});
