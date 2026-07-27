import {
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
  REST_ROUTES,
} from '@zombio/contracts';

export interface JsonApiTransport {
  post(path: string, body: unknown): Promise<unknown>;
}

export async function requestAdultEligibilityProof(
  transport: JsonApiTransport,
  dateOfBirth: string,
) {
  const body = PreRegistrationEligibilityProofRequestSchema.parse({ dateOfBirth });
  const response = await transport.post(
    REST_ROUTES.createPreRegistrationEligibilityProof.path,
    body,
  );
  return PreRegistrationEligibilityProofResponseSchema.parse(response);
}
