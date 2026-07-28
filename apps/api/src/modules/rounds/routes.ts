import {
  ApiErrorSchema,
  CreateRoundInviteRequestSchema,
  ForfeitRoundRequestSchema,
  JoinRoundRequestSchema,
  ParticipantSchema,
  REST_ROUTES,
  RoundForfeitReceiptSchema,
  RoundInviteReceiptSchema,
  RoundListQuerySchema,
  RoundListSchema,
  RoundPathParamsSchema,
  RoundRosterSchema,
  RoundStateSchema,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { bearerToken, sendApiModuleError } from '../auth/http';
import type { AuthService } from '../auth/service';
import type { RoundService } from './service';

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
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.rounds.listRounds(principal, {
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
    REST_ROUTES.getRoundRoster.path,
    {
      schema: {
        params: RoundPathParamsSchema,
        response: { 200: RoundRosterSchema, 401: ApiErrorSchema, 404: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.rounds.getRoundRoster(request.params.roundId, principal);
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
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.createRoundInvite.path,
    {
      schema: {
        body: CreateRoundInviteRequestSchema,
        params: RoundPathParamsSchema,
        response: {
          201: RoundInviteReceiptSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        const invite = await dependencies.rounds.createInvite(
          request.params.roundId,
          principal,
          request.body,
          request.id,
        );
        return reply.status(201).send(invite);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.forfeitRound.path,
    {
      schema: {
        body: ForfeitRoundRequestSchema,
        params: RoundPathParamsSchema,
        response: {
          200: RoundForfeitReceiptSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.rounds.forfeitRound(
          request.params.roundId,
          principal,
          request.body,
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
