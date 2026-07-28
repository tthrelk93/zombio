import {
  AdminCancelRoundRequestSchema,
  AdminCreateRoundRequestSchema,
  AdminInvitePathParamsSchema,
  AdminListQuerySchema,
  AdminPlayerPathParamsSchema,
  AdminRoundPathParamsSchema,
  CreateGeneralInviteRequestSchema,
  ModerationActionRequestSchema,
  RevokeGeneralInviteRequestSchema,
} from '@zombio/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { ApiModuleError } from '../auth/errors';
import { bearerToken, sendApiModuleError } from '../auth/http';
import type { ElevationTokenVerifier } from '../passkeys/types';
import type { AdminService } from './service';
import type { AuthenticatedSessionPrincipal } from './types';

const ListQuerySchema = AdminListQuerySchema;
const RoundPlayerParamsSchema = AdminRoundPathParamsSchema.extend({ playerId: z.string().uuid() });
const RedactedEventQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  view: z.literal('redacted'),
});
const LegacyModerationSchema = ModerationActionRequestSchema.extend({
  reportId: z.string().uuid().optional(),
});

export interface AdminAccessTokenAuthenticator {
  authenticateAccessToken(token: string): Promise<AuthenticatedSessionPrincipal>;
}

export interface AdminRouteDependencies {
  readonly admin: AdminService;
  readonly auth: AdminAccessTokenAuthenticator;
  readonly elevation?: ElevationTokenVerifier;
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

async function elevatedPrincipal(
  request: FastifyRequest,
  dependencies: AdminRouteDependencies,
): Promise<AuthenticatedSessionPrincipal> {
  const authenticated = await principal(request, dependencies.auth);
  const token = request.headers['x-admin-elevation'];
  if (dependencies.elevation === undefined || typeof token !== 'string' || token.length === 0) {
    throw new ApiModuleError('AUTH_REQUIRED', 'A current passkey elevation is required', 403);
  }
  await dependencies.elevation.verify(token, authenticated);
  return authenticated;
}

export async function registerAdminRoutes(
  server: FastifyInstance,
  dependencies: AdminRouteDependencies,
): Promise<void> {
  server.get('/api/v1/admin/session', async (request, reply) => {
    try {
      return await dependencies.admin.session(await principal(request, dependencies.auth));
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post('/api/v1/admin/rounds', async (request, reply) => {
    try {
      const input = parse(AdminCreateRoundRequestSchema, request.body);
      const receipt = await dependencies.admin.createRound(
        await elevatedPrincipal(request, dependencies),
        input,
        request.id,
      );
      return reply.status(201).send(receipt);
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post('/api/v1/admin/rounds/:roundId/cancellation', async (request, reply) => {
    try {
      const { roundId } = parse(AdminRoundPathParamsSchema, request.params);
      const { reason } = parse(AdminCancelRoundRequestSchema, request.body);
      return await dependencies.admin.cancelRound(
        await elevatedPrincipal(request, dependencies),
        roundId,
        reason,
        request.id,
      );
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post('/api/v1/admin/rounds/:roundId/emergency-stop', async (request, reply) => {
    try {
      const { roundId } = parse(AdminRoundPathParamsSchema, request.params);
      const { reason } = parse(AdminCancelRoundRequestSchema, request.body);
      return await dependencies.admin.emergencyStopRound(
        await elevatedPrincipal(request, dependencies),
        roundId,
        reason,
        request.id,
      );
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/rounds/:roundId/readiness', async (request, reply) => {
    try {
      const { roundId } = parse(AdminRoundPathParamsSchema, request.params);
      return await dependencies.admin.getRoundReadiness(
        await elevatedPrincipal(request, dependencies),
        roundId,
      );
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post('/api/v1/admin/rounds/:roundId/general-invites', async (request, reply) => {
    try {
      const { roundId } = parse(AdminRoundPathParamsSchema, request.params);
      const input = parse(CreateGeneralInviteRequestSchema, request.body);
      const invite = await dependencies.admin.createGeneralInvite(
        await elevatedPrincipal(request, dependencies),
        roundId,
        input,
        request.id,
      );
      return reply.status(201).send(invite);
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/rounds/:roundId/general-invites', async (request, reply) => {
    try {
      const { roundId } = parse(AdminRoundPathParamsSchema, request.params);
      return await dependencies.admin.listGeneralInvites(
        await elevatedPrincipal(request, dependencies),
        roundId,
      );
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post(
    '/api/v1/admin/rounds/:roundId/general-invites/:inviteId/revocation',
    async (request, reply) => {
      try {
        const { inviteId, roundId } = parse(AdminInvitePathParamsSchema, request.params);
        const { reason } = parse(RevokeGeneralInviteRequestSchema, request.body);
        return await dependencies.admin.revokeGeneralInvite(
          await elevatedPrincipal(request, dependencies),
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

  server.get('/api/v1/admin/rounds', async (request, reply) => {
    try {
      const query = parse(ListQuerySchema, request.query);
      return await dependencies.admin.listRounds(await elevatedPrincipal(request, dependencies), {
        limit: query.limit,
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        ...(query.status === undefined ? {} : { status: query.status }),
      });
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/rounds/:roundId', async (request, reply) => {
    try {
      const { roundId } = parse(AdminRoundPathParamsSchema, request.params);
      return await dependencies.admin.getRound(
        await elevatedPrincipal(request, dependencies),
        roundId,
      );
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/players', async (request, reply) => {
    try {
      const query = parse(ListQuerySchema, request.query);
      return await dependencies.admin.listPlayers(await elevatedPrincipal(request, dependencies), {
        limit: query.limit,
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        ...(query.status === undefined ? {} : { status: query.status }),
      });
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.get('/api/v1/admin/abuse-reports', async (request, reply) => {
    try {
      const query = parse(ListQuerySchema, request.query);
      return {
        page: { nextCursor: null },
        reports: await dependencies.admin.listIncidents(
          await elevatedPrincipal(request, dependencies),
          query.limit,
        ),
      };
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post('/api/v1/admin/players/:playerId/moderation-actions', async (request, reply) => {
    try {
      const { playerId } = parse(AdminPlayerPathParamsSchema, request.params);
      const input = parse(LegacyModerationSchema, request.body);
      const receipt = await dependencies.admin.moderatePlayer(
        await elevatedPrincipal(request, dependencies),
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
        const { reason } = parse(AdminCancelRoundRequestSchema, request.body);
        await dependencies.admin.forfeitPlayer(
          await elevatedPrincipal(request, dependencies),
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
      const { roundId } = parse(AdminRoundPathParamsSchema, request.params);
      const query = parse(RedactedEventQuerySchema, request.query);
      return {
        events: await dependencies.admin.listRedactedEvents(
          await elevatedPrincipal(request, dependencies),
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
          await elevatedPrincipal(request, dependencies),
          query.limit,
        ),
        page: { nextCursor: null },
      };
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });
}
