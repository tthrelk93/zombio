import {
  ApiErrorSchema,
  CreateSessionRequestSchema,
  EmptyResponseSchema,
  RefreshSessionRequestSchema,
  REST_ROUTES,
  TokenSetSchema,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { bearerToken, sendApiModuleError } from './http';
import type { AuthService } from './service';

export async function registerAuthRoutes(
  server: FastifyInstance,
  auth: AuthService,
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();

  app.post(
    REST_ROUTES.createSession.path,
    {
      schema: {
        body: CreateSessionRequestSchema,
        response: { 200: TokenSetSchema, 401: ApiErrorSchema, 403: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        return await auth.createSession(request.body, request.id);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.refreshSession.path,
    {
      schema: {
        body: RefreshSessionRequestSchema,
        response: { 200: TokenSetSchema, 401: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        return await auth.refreshSession(request.body, request.id);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  app.delete(
    REST_ROUTES.deleteSession.path,
    { schema: { response: { 200: EmptyResponseSchema, 401: ApiErrorSchema } } },
    async (request, reply) => {
      try {
        const principal = await auth.authenticateAccessToken(bearerToken(request));
        await auth.logout(principal, request.id);
        return null;
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
