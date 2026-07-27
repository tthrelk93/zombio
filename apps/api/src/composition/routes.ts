import { randomBytes, randomUUID } from 'node:crypto';

import {
  AbuseReportReceiptSchema,
  ApiErrorSchema,
  ClientWebSocketMessageSchema,
  CreateSafetyBlockRequestSchema,
  HealthSchema,
  LocationSampleReceiptSchema,
  LocationSampleRequestSchema,
  NearbyTargetsSchema,
  ReportPlayerRequestSchema,
  REST_ROUTES,
  RoundPathParamsSchema,
  RoundSnapshotMessageSchema,
  SafetyBlockReceiptSchema,
} from '@zombio/contracts';
import { LocationIngestionError } from '@zombio/location';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { ApiModuleError } from '../modules/auth/errors';
import { bearerToken, sendApiModuleError } from '../modules/auth/http';
import { LocationAccessError } from '../modules/location';
import { SafetyRequestError } from '../modules/safety';
import type { ApiComposition } from './runtime';

function routeError(error: unknown): unknown {
  if (error instanceof LocationAccessError) {
    return error.code === 'AUTH_REQUIRED'
      ? new ApiModuleError('AUTH_REQUIRED', error.message, 401)
      : new ApiModuleError('RESOURCE_NOT_FOUND', error.message, 404);
  }
  if (error instanceof LocationIngestionError) {
    return new ApiModuleError('VALIDATION_FAILED', error.message, 400);
  }
  if (error instanceof SafetyRequestError) {
    return error.code === 'AUTH_REQUIRED'
      ? new ApiModuleError('AUTH_REQUIRED', error.message, 401)
      : new ApiModuleError('VALIDATION_FAILED', error.message, 400);
  }
  return error;
}

export async function registerCompositionRoutes(
  server: FastifyInstance,
  runtime: ApiComposition,
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();

  app.get(
    REST_ROUTES.health.path,
    { schema: { response: { 200: HealthSchema } } },
    async (_request, reply) => {
      await runtime.health();
      return reply.send({
        status: 'ok',
        time: runtime.clock.now().toISOString(),
        version: '0.1.0',
      });
    },
  );

  app.post(
    REST_ROUTES.submitLocation.path,
    {
      schema: {
        body: LocationSampleRequestSchema,
        params: RoundPathParamsSchema,
        response: {
          200: LocationSampleReceiptSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await runtime.auth.authenticateAccessToken(bearerToken(request));
        return await runtime.locations.submit({
          body: request.body,
          principal: {
            accountId: principal.accountId,
            kind: 'player',
            platform: await runtime.locationPlatform(principal.accountId),
            playerId: principal.playerId,
          },
          roundId: request.params.roundId,
          source: 'device_gps',
          subjectPlayerId: principal.playerId,
        });
      } catch (error) {
        return sendApiModuleError(routeError(error), reply, request.id);
      }
    },
  );

  app.get(
    REST_ROUTES.listNearbyTargets.path,
    {
      schema: {
        params: RoundPathParamsSchema,
        response: { 200: NearbyTargetsSchema, 401: ApiErrorSchema },
      },
    },
    async (request, reply) => {
      try {
        const principal = await runtime.auth.authenticateAccessToken(bearerToken(request));
        return {
          observedAt: runtime.clock.now().toISOString(),
          targets: [...(await runtime.listNearbyTargets(request.params.roundId, principal))],
        };
      } catch (error) {
        return sendApiModuleError(routeError(error), reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.reportPlayer.path,
    {
      schema: {
        body: ReportPlayerRequestSchema,
        response: {
          201: AbuseReportReceiptSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await runtime.auth.authenticateAccessToken(bearerToken(request));
        const receipt = await runtime.reports.report({ principal, ...request.body });
        return reply.status(201).send(receipt);
      } catch (error) {
        return sendApiModuleError(routeError(error), reply, request.id);
      }
    },
  );

  app.post(
    REST_ROUTES.createSafetyBlock.path,
    {
      schema: {
        body: CreateSafetyBlockRequestSchema,
        response: {
          201: SafetyBlockReceiptSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const principal = await runtime.auth.authenticateAccessToken(bearerToken(request));
        if (principal.playerId === request.body.blockedPlayerId) {
          throw new ApiModuleError('VALIDATION_FAILED', 'Players cannot block themselves', 400);
        }
        const receipt = await runtime.createSafetyBlock(
          principal,
          request.body.blockedPlayerId,
          request.body.idempotencyKey,
        );
        return reply.status(201).send(receipt);
      } catch (error) {
        return sendApiModuleError(routeError(error), reply, request.id);
      }
    },
  );

  app.get('/api/v1/ws', { websocket: true }, (socket, request) => {
    let unsubscribe: (() => void) | undefined;
    const principalPromise = runtime.auth.authenticateAccessToken(bearerToken(request));
    socket.send(
      JSON.stringify({
        connectionId: randomUUID(),
        eventId: randomUUID(),
        occurredAt: runtime.clock.now().toISOString(),
        resumeToken: randomBytes(32).toString('base64url'),
        type: 'connection.ready',
        version: 1,
      }),
    );
    socket.on('message', (raw) => {
      void (async () => {
        const parsed = ClientWebSocketMessageSchema.safeParse(JSON.parse(raw.toString()));
        if (!parsed.success) return;
        const principal = await principalPromise;
        if (parsed.data.type === 'round.subscribe') {
          const state = await runtime.rounds.getRound(parsed.data.roundId, principal);
          const snapshot = RoundSnapshotMessageSchema.parse({
            eventId: randomUUID(),
            occurredAt: runtime.clock.now().toISOString(),
            state,
            type: 'round.snapshot',
            version: 1,
          });
          socket.send(JSON.stringify(snapshot));
          unsubscribe?.();
          unsubscribe = runtime.realtime.subscribe(parsed.data.roundId, {
            participantId: principal.playerId,
            send: (message) => socket.send(JSON.stringify(message)),
          });
        }
        if (parsed.data.type === 'location.sample') {
          await runtime.locations.submit({
            body: parsed.data.sample,
            principal: {
              accountId: principal.accountId,
              kind: 'player',
              platform: await runtime.locationPlatform(principal.accountId),
              playerId: principal.playerId,
            },
            roundId: parsed.data.roundId,
            source: 'device_gps',
            subjectPlayerId: principal.playerId,
          });
        }
      })().catch(() => socket.close(1008, 'invalid request'));
    });
    socket.on('close', () => unsubscribe?.());
    socket.on('error', () => unsubscribe?.());
    void principalPromise.catch(() => socket.close(1008, 'authentication required'));
  });
}
