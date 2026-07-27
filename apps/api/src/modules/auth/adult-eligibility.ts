import { randomBytes } from 'node:crypto';

import {
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
  REST_ROUTES,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';

export const ADULT_ELIGIBILITY_PROOF_TTL_MS = 10 * 60_000;

export interface AdultEligibilityProofRouteOptions {
  readonly createToken?: () => string;
  readonly now?: () => Date;
}

function isAtLeastEighteen(dateOfBirth: string, now: Date): boolean {
  const [birthYear, birthMonth, birthDay] = dateOfBirth.split('-').map(Number);
  if (birthYear === undefined || birthMonth === undefined || birthDay === undefined) {
    return false;
  }

  let age = now.getUTCFullYear() - birthYear;
  const currentMonth = now.getUTCMonth() + 1;
  if (currentMonth < birthMonth || (currentMonth === birthMonth && now.getUTCDate() < birthDay)) {
    age -= 1;
  }
  return age >= 18;
}

export function registerAdultEligibilityProofRoute(
  app: FastifyInstance,
  options: AdultEligibilityProofRouteOptions = {},
): void {
  const now = options.now ?? (() => new Date());
  const createToken = options.createToken ?? (() => randomBytes(32).toString('base64url'));

  app.post(REST_ROUTES.createPreRegistrationEligibilityProof.path, async (request, reply) => {
    const input = PreRegistrationEligibilityProofRequestSchema.parse(request.body);
    const issuedAt = now();

    if (!isAtLeastEighteen(input.dateOfBirth, issuedAt)) {
      return reply.code(422).send({ code: 'adult_eligibility_required' });
    }

    return PreRegistrationEligibilityProofResponseSchema.parse({
      adultEligibilityToken: createToken(),
      expiresAt: new Date(issuedAt.getTime() + ADULT_ELIGIBILITY_PROOF_TTL_MS).toISOString(),
    });
  });
}
