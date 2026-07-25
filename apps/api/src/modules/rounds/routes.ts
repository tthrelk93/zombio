import { z } from 'zod';

import {
  ApiErrorSchema,
  JoinRoundRequestSchema,
  ParticipantSchema,
  REST_ROUTES,
  RoundListQuerySchema,
  RoundListSchema,
  RoundPathParamsSchema,
  RoundStateSchema,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { bearerToken, sendApiModuleError } from '../auth/http';
import type { AuthService } from '../auth/service';
import type { RoundService } from './service';

const InviteHeadersSchema = z.object({
  'x-round-invite-code': z.string().min(24).max(256),
});

export async function registerRoundRoutes(
  server: FastifyInstance,
  dependencies: { readonly auth: AuthService; readonly rounds: RoundService },
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();

  app.get(
    REST_ROUTES.listRounds.path,
    {
      schema: {
        querystring: RoundListQuerySchema,
        response: { 200: RoundListSchema, 401: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.rounds.listRounds({
          limit: request.query.limit,
          ...(request.query.cursor === undefined ? {} : { cursor: request.query.cursor }),
          ...(request.query.status === undefined ? {} : { status: request.query.status }),
        });
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.get(
    REST_ROUTES.getRound.path,
    {
      schema: {
        params: RoundPathParamsSchema,
        response: { 200: RoundStateSchema, 401: ApiErrorSchema, 404: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.rounds.getRound(request.params.roundId, principal);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.joinRound.path,
    {
      schema: {
        body: JoinRoundRequestSchema,
        headers: InviteHeadersSchema,
        params: RoundPathParamsSchema,
        response: {
          200: ParticipantSchema,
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
        return await dependencies.rounds.joinRound(
          request.params.roundId,
          principal,
          request.body,
          request.headers['x-round-invite-code'],
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
