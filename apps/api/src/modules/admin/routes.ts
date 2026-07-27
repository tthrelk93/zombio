import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { ApiModuleError } from '../auth/errors';
import { bearerToken, sendApiModuleError } from '../auth/http';
import type { AuthenticatedSessionPrincipal } from './types';
import type { AdminService } from './service';

const UuidSchema = z.string().uuid();
const TimestampSchema = z.string().datetime({ offset: true });
const ListQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });
const RoundParamsSchema = z.object({ roundId: UuidSchema });
const InviteParamsSchema = RoundParamsSchema.extend({ inviteId: UuidSchema });
const PlayerParamsSchema = z.object({ playerId: UuidSchema });
const RoundPlayerParamsSchema = RoundParamsSchema.extend({ playerId: UuidSchema });
const RedactedEventQuerySchema = ListQuerySchema.extend({ view: z.literal('redacted') });
const CreateInviteSchema = z.object({
  expiresAt: TimestampSchema,
  label: z.string().trim().min(1).max(100),
  maxUses: z.number().int().positive().nullable(),
});
const ReasonSchema = z.object({ reason: z.string().trim().min(1).max(1_000) });
const ModerationSchema = ReasonSchema.extend({
  action: z.enum(['suspend', 'reinstate', 'dismiss_report']),
  reportId: UuidSchema.optional(),
});

export interface AdminAccessTokenAuthenticator {
  authenticateAccessToken(token: string): Promise<AuthenticatedSessionPrincipal>;
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiModuleError('VALIDATION_FAILED', 'The administrator request is invalid', 400);
  }
  return result.data;
}

async function principal(
  request: FastifyRequest,
  auth: AdminAccessTokenAuthenticator,
): Promise<AuthenticatedSessionPrincipal> {
  return auth.authenticateAccessToken(bearerToken(request));
}

export async function registerAdminRoutes(
  server: FastifyInstance,
  dependencies: { readonly admin: AdminService; readonly auth: AdminAccessTokenAuthenticator },
): Promise<void> {
  server.get('/api/v1/admin/session', async (request, reply) => {
    try {
      return await dependencies.admin.session(await principal(request, dependencies.auth));
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/rounds', async (request, reply) => {
    try {
      const query = parse(ListQuerySchema, request.query);
      return {
        rounds: await dependencies.admin.listRounds(
          await principal(request, dependencies.auth),
          query.limit,
        ),
      };
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/rounds/:roundId/invites', async (request, reply) => {
    try {
      const { roundId } = parse(RoundParamsSchema, request.params);
      return {
        invites: await dependencies.admin.listInvites(
          await principal(request, dependencies.auth),
          roundId,
        ),
      };
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post('/api/v1/admin/rounds/:roundId/invites', async (request, reply) => {
    try {
      const { roundId } = parse(RoundParamsSchema, request.params);
      const input = parse(CreateInviteSchema, request.body);
      const invite = await dependencies.admin.createInvite(
        await principal(request, dependencies.auth),
        roundId,
        input,
        request.id,
      );
      return reply.status(201).send(invite);
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post(
    '/api/v1/admin/rounds/:roundId/invites/:inviteId/revocation',
    async (request, reply) => {
      try {
        const { inviteId, roundId } = parse(InviteParamsSchema, request.params);
        const { reason } = parse(ReasonSchema, request.body);
        return await dependencies.admin.revokeInvite(
          await principal(request, dependencies.auth),
          roundId,
          inviteId,
          reason,
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  server.get('/api/v1/admin/abuse-reports', async (request, reply) => {
    try {
      const query = parse(ListQuerySchema, request.query);
      return {
        reports: await dependencies.admin.listIncidents(
          await principal(request, dependencies.auth),
          query.limit,
        ),
      };
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post('/api/v1/admin/players/:playerId/moderation-actions', async (request, reply) => {
    try {
      const { playerId } = parse(PlayerParamsSchema, request.params);
      const input = parse(ModerationSchema, request.body);
      const receipt = await dependencies.admin.moderatePlayer(
        await principal(request, dependencies.auth),
        playerId,
        {
          action: input.action,
          reason: input.reason,
          ...(input.reportId === undefined ? {} : { reportId: input.reportId }),
        },
        request.id,
      );
      return reply.status(200).send(receipt);
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post(
    '/api/v1/admin/rounds/:roundId/players/:playerId/forfeitures',
    async (request, reply) => {
      try {
        const { playerId, roundId } = parse(RoundPlayerParamsSchema, request.params);
        const { reason } = parse(ReasonSchema, request.body);
        await dependencies.admin.forfeitPlayer(
          await principal(request, dependencies.auth),
          roundId,
          playerId,
          reason,
          request.id,
        );
        return reply.status(204).send();
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  server.get('/api/v1/admin/rounds/:roundId/events', async (request, reply) => {
    try {
      const { roundId } = parse(RoundParamsSchema, request.params);
      const query = parse(RedactedEventQuerySchema, request.query);
      return {
        events: await dependencies.admin.listRedactedEvents(
          await principal(request, dependencies.auth),
          roundId,
          query.limit,
        ),
      };
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/audit-events', async (request, reply) => {
    try {
      const query = parse(ListQuerySchema, request.query);
      return {
        events: await dependencies.admin.listAuditEvents(
          await principal(request, dependencies.auth),
          query.limit,
        ),
      };
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });
}
