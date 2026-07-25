import { z } from 'zod';
import { ErrorCodeSchema } from './errors.js';
import {
  InfectionSchema,
  ParticipantIdSchema,
  ProximityGrantSchema,
  RoundIdSchema,
  RoundSummarySchema,
  TimestampSchema,
} from './models.js';

const messageEnvelope = {
  messageId: z.string().uuid(),
  sentAt: TimestampSchema,
};

export const ClientWebSocketMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...messageEnvelope,
      type: z.literal('session.authenticate'),
      payload: z.object({ accessToken: z.string().min(1) }).strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('round.subscribe'),
      payload: z.object({ roundId: RoundIdSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('round.unsubscribe'),
      payload: z.object({ roundId: RoundIdSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('connection.ping'),
      payload: z.object({}).strict(),
    })
    .strict(),
]);

export const ServerWebSocketMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...messageEnvelope,
      type: z.literal('session.authenticated'),
      payload: z.object({ expiresAt: TimestampSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('round.snapshot'),
      payload: z
        .object({
          round: RoundSummarySchema,
          selfParticipantId: ParticipantIdSchema,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('round.updated'),
      payload: RoundSummarySchema,
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('proximity.threat-entered'),
      payload: z
        .object({
          threatParticipantId: ParticipantIdSchema,
          proximityGrant: ProximityGrantSchema,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('proximity.threat-left'),
      payload: z.object({ threatParticipantId: ParticipantIdSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('infection.pending'),
      payload: InfectionSchema,
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('infection.resolved'),
      payload: InfectionSchema,
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('round.completed'),
      payload: z
        .object({
          roundId: RoundIdSchema,
          winnerParticipantId: ParticipantIdSchema,
          endedAt: TimestampSchema,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('connection.pong'),
      payload: z.object({}).strict(),
    })
    .strict(),
  z
    .object({
      ...messageEnvelope,
      type: z.literal('error'),
      payload: z
        .object({
          code: ErrorCodeSchema,
          message: z.string().min(1).max(500),
          retryable: z.boolean(),
        })
        .strict(),
    })
    .strict(),
]);

export type ClientWebSocketMessage = z.infer<
  typeof ClientWebSocketMessageSchema
>;
export type ServerWebSocketMessage = z.infer<
  typeof ServerWebSocketMessageSchema
>;

export const WEBSOCKET_CLOSE_CODES = Object.freeze({
  normal: 1000,
  protocolError: 1002,
  invalidPayload: 4000,
  authenticationRequired: 4001,
  authenticationExpired: 4002,
  forbidden: 4003,
  rateLimited: 4008,
  serverRestart: 4012,
});
