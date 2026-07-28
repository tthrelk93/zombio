import {
  AdminElevationTokenSchema,
  AdminPasskeyAuthenticationOptionsSchema,
  AdminPasskeyAuthenticationVerificationSchema,
  AdminPasskeyRegistrationOptionsRequestSchema,
  AdminPasskeyRegistrationOptionsSchema,
  AdminPasskeyRegistrationVerificationSchema,
  AdminPasskeySchema,
  ApiErrorSchema,
} from '@zombio/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { bearerToken, sendApiModuleError } from '../auth/http';
import type { AdminAccessTokenAuthenticator } from '../admin/routes';
import type { AuthenticatedSessionPrincipal } from '../admin/types';
import type { PasskeyService } from './service';
import type { ElevationTokenVerifier } from './types';

export const ADMIN_ELEVATION_HEADER = 'x-admin-elevation';

export async function verifyOptionalElevation(
  request: FastifyRequest,
  principal: AuthenticatedSessionPrincipal,
  verifier: ElevationTokenVerifier,
): Promise<boolean> {
  const value = request.headers[ADMIN_ELEVATION_HEADER];
  if (typeof value !== 'string' || value.length === 0) return false;
  await verifier.verify(value, principal);
  return true;
}

export async function registerPasskeyRoutes(
  server: FastifyInstance,
  dependencies: {
    readonly auth: AdminAccessTokenAuthenticator;
    readonly elevation: ElevationTokenVerifier;
    readonly passkeys: PasskeyService;
  },
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/v1/admin/passkeys/registration-options',
    {
      schema: {
        body: AdminPasskeyRegistrationOptionsRequestSchema,
        response: {
          200: AdminPasskeyRegistrationOptionsSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        const elevated = await verifyOptionalElevation(request, principal, dependencies.elevation);
        return await dependencies.passkeys.beginRegistration(principal, request.body, elevated);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    '/api/v1/admin/passkeys',
    {
      schema: {
        body: AdminPasskeyRegistrationVerificationSchema,
        response: { 201: AdminPasskeySchema, 401: ApiErrorSchema, 403: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        const passkey = await dependencies.passkeys.verifyRegistration(principal, request.body);
        return reply.status(201).send(passkey);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    '/api/v1/admin/elevation-options',
    {
      schema: {
        response: {
          200: AdminPasskeyAuthenticationOptionsSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.passkeys.beginAuthentication(principal);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    '/api/v1/admin/elevations',
    {
      schema: {
        body: AdminPasskeyAuthenticationVerificationSchema,
        response: {
          200: AdminElevationTokenSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.passkeys.verifyAuthentication(principal, request.body);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
