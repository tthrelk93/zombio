import {
  ApiErrorSchema,
  DevicePathParamsSchema,
  DeviceRegistrationSchema,
  OfficePilotDeviceRegistrationRequestSchema,
  REST_ROUTES,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { ApiModuleError } from '../auth/errors';
import { bearerToken, sendApiModuleError } from '../auth/http';
import type { AuthService } from '../auth/service';
import { InactiveDeviceSessionError, InvalidExpoPushTokenError } from './device-token-service';
import type { DeviceTokenService } from './device-token-service';

export async function registerNotificationRoutes(
  server: FastifyInstance,
  dependencies: { readonly auth: AuthService; readonly devices: DeviceTokenService },
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();
  app.put(
    REST_ROUTES.registerDevice.path,
    {
      schema: {
        body: OfficePilotDeviceRegistrationRequestSchema,
        params: DevicePathParamsSchema,
        response: {
          200: DeviceRegistrationSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        if (request.params.deviceId !== request.body.deviceId) {
          throw new ApiModuleError('VALIDATION_FAILED', 'Path and body device IDs must match', 400);
        }
        return await dependencies.devices.register({
          accountId: principal.accountId,
          ...request.body,
        });
      } catch (error) {
        if (error instanceof InvalidExpoPushTokenError) {
          return sendApiModuleError(
            new ApiModuleError('VALIDATION_FAILED', error.message, 400),
            reply,
            request.id,
          );
        }
        if (error instanceof InactiveDeviceSessionError) {
          return sendApiModuleError(
            new ApiModuleError('CONFLICT', error.message, 409),
            reply,
            request.id,
          );
        }
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
