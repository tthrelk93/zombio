import { randomBytes } from 'node:crypto';

import {
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
  REST_ROUTES,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';

import {
  ADULT_ELIGIBILITY_PROOF_MAX_LIFETIME_MS,
  AdultEligibilityProofService,
  type AdultEligibilityProofInput,
  type IssuedAdultEligibilityProof,
} from '../accounts/eligibility';
import { ApiModuleError } from './errors';

export const ADULT_ELIGIBILITY_PROOF_TTL_MS = ADULT_ELIGIBILITY_PROOF_MAX_LIFETIME_MS;

export interface AdultEligibilityProofIssuer {
  issue(input: AdultEligibilityProofInput): Promise<IssuedAdultEligibilityProof>;
}

export interface AdultEligibilityProofRouteOptions {
  readonly createToken?: () => string;
  readonly now?: () => Date;
  readonly proofs?: AdultEligibilityProofIssuer;
}

export const defaultAdultEligibilityProofs = new AdultEligibilityProofService(
  randomBytes(32),
  { now: () => new Date() },
  {
    lifetimeMs: ADULT_ELIGIBILITY_PROOF_TTL_MS,
    policyVersion: 'adult-v1',
  },
);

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
  const proofs =
    options.proofs ??
    (options.createToken === undefined ? defaultAdultEligibilityProofs : undefined);

  app.post(REST_ROUTES.createPreRegistrationEligibilityProof.path, async (request, reply) => {
    const parsed = PreRegistrationEligibilityProofRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ code: 'validation_failed' });
    }
    const input = parsed.data;

    if (proofs !== undefined) {
      try {
        const proof = await proofs.issue({ dateOfBirth: input.dateOfBirth });
        return PreRegistrationEligibilityProofResponseSchema.parse({
          adultEligibilityToken: proof.token,
          expiresAt: proof.expiresAt.toISOString(),
        });
      } catch (error) {
        if (error instanceof ApiModuleError && error.code === 'ADULT_ELIGIBILITY_REQUIRED') {
          return reply.code(422).send({ code: 'adult_eligibility_required' });
        }
        throw error;
      }
    }

    const issuedAt = now();

    if (!isAtLeastEighteen(input.dateOfBirth, issuedAt)) {
      return reply.code(422).send({ code: 'adult_eligibility_required' });
    }
    if (options.createToken === undefined) {
      throw new TypeError('Adult-eligibility proof token creation is unavailable');
    }

    return PreRegistrationEligibilityProofResponseSchema.parse({
      adultEligibilityToken: options.createToken(),
      expiresAt: new Date(issuedAt.getTime() + ADULT_ELIGIBILITY_PROOF_TTL_MS).toISOString(),
    });
  });
}
