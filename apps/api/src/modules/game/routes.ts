import {
  ApiErrorSchema,
  InfectionAttemptPathParamsSchema,
  InfectionAttemptSchema,
  REST_ROUTES,
  ReverseInfectionRequestSchema,
  RoundPathParamsSchema,
  StartInfectionRequestSchema,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { bearerToken, sendApiModuleError } from '../auth/http';
import type { AuthService } from '../auth/service';
import type { GameRuntimeService } from './service';

export async function registerGameRoutes(
  server: FastifyInstance,
  dependencies: { readonly auth: AuthService; readonly game: GameRuntimeService },
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();

  app.post(
    REST_ROUTES.startInfection.path,
    {
      schema: {
        body: StartInfectionRequestSchema,
        params: RoundPathParamsSchema,
        response: {
          200: InfectionAttemptSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
          429: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.game.startInfection(
          request.params.roundId,
          principal,
          request.body,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.reverseInfection.path,
    {
      schema: {
        body: ReverseInfectionRequestSchema,
        params: InfectionAttemptPathParamsSchema,
        response: {
          200: InfectionAttemptSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.game.reverseInfection(
          request.params.attemptId,
          principal,
          request.body,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
