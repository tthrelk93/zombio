import {
  AccountSchema,
  ApiErrorSchema,
  ConsentWithdrawalReceiptSchema,
  DeleteAccountReceiptSchema,
  DeleteAccountRequestSchema,
  DevicePathParamsSchema,
  DeviceRegistrationRequestSchema,
  DeviceRegistrationSchema,
  LocationConsentReceiptSchema,
  OfficePilotCreateAccountRequestSchema,
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
  REST_ROUTES,
  SetLocationConsentRequestSchema,
  UpdateAccountRequestSchema,
  WithdrawConsentRequestSchema,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { AuthService } from '../auth/service';
import { bearerToken, sendApiModuleError } from '../auth/http';
import type { AccountService } from './service';

export async function registerAccountRoutes(
  server: FastifyInstance,
  dependencies: { readonly accounts: AccountService; readonly auth: AuthService },
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();

  app.post(
    REST_ROUTES.createPreRegistrationEligibilityProof.path,
    {
      schema: {
        body: PreRegistrationEligibilityProofRequestSchema,
        response: {
          200: PreRegistrationEligibilityProofResponseSchema,
          400: ApiErrorSchema,
          403: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const proof = await dependencies.accounts.issueEligibilityProof(request.body);
        return {
          adultEligibilityToken: proof.token,
          expiresAt: proof.expiresAt.toISOString(),
        };
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.createAccount.path,
    {
      schema: {
        body: OfficePilotCreateAccountRequestSchema,
        response: {
          201: AccountSchema,
          400: ApiErrorSchema,
          403: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const account = await dependencies.accounts.createAccount(request.body, request.id);
        return reply.status(201).send(account);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.get(
    REST_ROUTES.getMe.path,
    { schema: { response: { 200: AccountSchema, 401: ApiErrorSchema, 404: ApiErrorSchema } } },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.accounts.getAccount(principal.accountId);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.patch(
    REST_ROUTES.updateMe.path,
    {
      schema: {
        body: UpdateAccountRequestSchema,
        response: {
          200: AccountSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        if (request.body.displayName === undefined) {
          return await dependencies.accounts.getAccount(principal.accountId);
        }
        return await dependencies.accounts.updateAccount(
          principal.accountId,
          request.body.displayName,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.withdrawConsent.path,
    {
      schema: {
        body: WithdrawConsentRequestSchema,
        response: {
          200: ConsentWithdrawalReceiptSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.accounts.withdrawConsent(
          principal.accountId,
          {
            consent: request.body.consent,
            idempotencyKey: request.body.idempotencyKey,
            ...(request.body.reason === undefined ? {} : { reason: request.body.reason }),
          },
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.put(
    REST_ROUTES.setLocationConsent.path,
    {
      schema: {
        body: SetLocationConsentRequestSchema,
        response: {
          200: LocationConsentReceiptSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.accounts.setLocationConsent(
          principal.accountId,
          request.body,
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.deleteMe.path,
    {
      schema: {
        body: DeleteAccountRequestSchema,
        response: {
          202: DeleteAccountReceiptSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        const receipt = await dependencies.accounts.requestDeletion(
          principal.accountId,
          request.id,
        );
        return reply.status(202).send(receipt);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.put(
    REST_ROUTES.registerDevice.path,
    {
      schema: {
        body: DeviceRegistrationRequestSchema,
        params: DevicePathParamsSchema,
        response: {
          200: DeviceRegistrationSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.accounts.registerDevice(
          principal.accountId,
          request.params.deviceId,
          request.body,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
