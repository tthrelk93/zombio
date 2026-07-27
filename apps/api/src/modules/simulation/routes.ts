import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { AdminAccessTokenAuthenticator } from '../admin/routes';
import { ApiModuleError } from '../auth/errors';
import { bearerToken, sendApiModuleError } from '../auth/http';
import type { SimulationService } from './service';

const UuidSchema = z.string().uuid();
const RoundParamsSchema = z.object({ roundId: UuidSchema });
const ParticipantParamsSchema = RoundParamsSchema.extend({ participantId: UuidSchema });
const SeedSchema = z.object({ seed: z.number().int().nonnegative() });
const ClockSchema = z.object({ milliseconds: z.number().int().positive() });
const ParticipantSchema = z.object({
  displayName: z.string().trim().min(1).max(40),
  initialState: z.enum(['survivor', 'zombie_active']),
  zone: z.string().trim().min(1).max(100),
});
const MovementSchema = z.object({
  direction: z.enum(['north', 'south', 'east', 'west', 'stay']),
  reason: z.string().trim().min(1).max(1_000),
  stepMeters: z.number().int().min(0).max(1_000),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiModuleError('VALIDATION_FAILED', 'The simulation request is invalid', 400);
  }
  return result.data;
}

export async function registerSimulationRoutes(
  server: FastifyInstance,
  dependencies: {
    readonly auth: AdminAccessTokenAuthenticator;
    readonly simulation: SimulationService;
  },
): Promise<void> {
  server.get('/api/v1/admin/development/rounds/:roundId/simulation', async (request, reply) => {
    try {
      const { roundId } = parse(RoundParamsSchema, request.params);
      const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
      return await dependencies.simulation.getState(principal, roundId);
    } catch (error) {
      return sendApiModuleError(error, reply, request.id);
    }
  });

  server.post(
    '/api/v1/admin/development/rounds/:roundId/simulation/seed',
    async (request, reply) => {
      try {
        const { roundId } = parse(RoundParamsSchema, request.params);
        const { seed } = parse(SeedSchema, request.body);
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.simulation.setSeed(principal, roundId, seed, request.id);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  server.post(
    '/api/v1/admin/development/rounds/:roundId/simulation/clock-advancements',
    async (request, reply) => {
      try {
        const { roundId } = parse(RoundParamsSchema, request.params);
        const { milliseconds } = parse(ClockSchema, request.body);
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.simulation.advanceClock(
          principal,
          roundId,
          milliseconds,
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  server.post(
    '/api/v1/admin/development/rounds/:roundId/simulated-participants',
    async (request, reply) => {
      try {
        const { roundId } = parse(RoundParamsSchema, request.params);
        const input = parse(ParticipantSchema, request.body);
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        const participant = await dependencies.simulation.addParticipant(
          principal,
          roundId,
          input,
          request.id,
        );
        return reply.status(201).send(participant);
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );

  server.post(
    '/api/v1/admin/development/rounds/:roundId/simulated-participants/:participantId/movements',
    async (request, reply) => {
      try {
        const { participantId, roundId } = parse(ParticipantParamsSchema, request.params);
        const input = parse(MovementSchema, request.body);
        const principal = await dependencies.auth.authenticateAccessToken(bearerToken(request));
        return await dependencies.simulation.moveParticipant(
          principal,
          roundId,
          participantId,
          input,
          request.id,
        );
      } catch (error) {
        return sendApiModuleError(error, reply, request.id);
      }
    },
  );
}
