import {
  PreRegistrationEligibilityProofResponseSchema,
} from '@zombio/contracts';
import { ManualClock } from '@zombio/test-support';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { AdultEligibilityProofService } from '../accounts/eligibility';
import { registerAdultEligibilityProofRoute } from './adult-eligibility';

describe('pre-registration adult eligibility runtime', () => {
  it('issues a signed single-use account-registration proof from the sealed request body', async () => {
    const clock = new ManualClock();
    const proofs = new AdultEligibilityProofService(new Uint8Array(32).fill(7), clock, {
      policyVersion: 'adult-v4',
    });
    const app = Fastify();
    registerAdultEligibilityProofRoute(app, { proofs });

    const response = await app.inject({
      method: 'POST',
      payload: { dateOfBirth: '2000-01-01' },
      url: '/api/v1/adult-eligibility-proofs',
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    const body = PreRegistrationEligibilityProofResponseSchema.parse(response.json());
    expect(body).not.toHaveProperty('dateOfBirth');
    await expect(proofs.verify(body.adultEligibilityToken, clock.now())).resolves.toMatchObject({
      eligible: true,
      policyVersion: 'adult-v4',
    });
    await expect(proofs.verify(body.adultEligibilityToken, clock.now())).rejects.toMatchObject({
      code: 'ADULT_ELIGIBILITY_REQUIRED',
    });
  });

  it('rejects malformed and underage requests without issuing evidence', async () => {
    const clock = new ManualClock();
    const proofs = new AdultEligibilityProofService(new Uint8Array(32).fill(8), clock, {
      policyVersion: 'adult-v4',
    });
    const app = Fastify();
    registerAdultEligibilityProofRoute(app, { proofs });

    const malformed = await app.inject({
      method: 'POST',
      payload: { dateOfBirth: 'not-a-date' },
      url: '/api/v1/adult-eligibility-proofs',
    });
    const underage = await app.inject({
      method: 'POST',
      payload: { dateOfBirth: '2010-01-01' },
      url: '/api/v1/adult-eligibility-proofs',
    });
    await app.close();

    expect(malformed.statusCode).toBe(400);
    expect(underage.statusCode).toBe(422);
  });
});
