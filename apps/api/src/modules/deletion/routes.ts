import {
  ApiErrorSchema,
  PublicDeletionCompletionSchema,
  PublicDeletionRequestReceiptSchema,
  PublicDeletionRequestSchema,
  PublicDeletionVerificationSchema,
  REST_ROUTES,
} from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { sendApiModuleError } from '../auth/http';
import type { DeletionService } from './service';

export async function registerDeletionRoutes(
  server: FastifyInstance,
  deletion: DeletionService,
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();

  app.post(
    REST_ROUTES.requestPublicDeletion.path,
    {
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
      schema: {
        body: PublicDeletionRequestSchema,
        response: { 202: PublicDeletionRequestReceiptSchema },
      },
    },
    async (request, reply) => {
      const receipt = await deletion.requestPublicDeletion(request.body.email);
      return reply.status(202).send(receipt);
    },
  );

  app.post(
    REST_ROUTES.verifyPublicDeletion.path,
    {
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
      schema: {
        body: PublicDeletionVerificationSchema,
        response: { 202: PublicDeletionCompletionSchema, 400: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        const receipt = await deletion.verifyPublicDeletion(request.body.token, request.id);
        return reply.status(202).send(receipt);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
