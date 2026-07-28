import { z } from 'zod';

import {
  NonNegativeIntegerSchema,
  OpaqueTokenSchema,
  ParticipantStateSchema,
  TimestampSchema,
  UuidSchema,
  WinningSideSchema,
} from './common';
import { ErrorCodeSchema } from './errors';
import { LocationSampleRequestSchema, RoundStateSchema } from './rest';

const ClientEnvelopeSchema = z.object({
  version: z.literal(1),
  requestId: z.string().min(1).max(128),
});

export const ClientSubscribeRoundMessageSchema = ClientEnvelopeSchema.extend({
  type: z.literal('round.subscribe'),
  roundId: UuidSchema,
  afterRevision: NonNegativeIntegerSchema.nullable(),
});

export const ClientLocationSampleMessageSchema = ClientEnvelopeSchema.extend({
  type: z.literal('location.sample'),
  roundId: UuidSchema,
  sample: LocationSampleRequestSchema,
});

export const ClientHeartbeatMessageSchema = ClientEnvelopeSchema.extend({
  type: z.literal('heartbeat'),
  sentAt: TimestampSchema,
});

export const ClientWebSocketMessageSchema = z.discriminatedUnion('type', [
  ClientSubscribeRoundMessageSchema,
  ClientLocationSampleMessageSchema,
  ClientHeartbeatMessageSchema,
]);
export type ClientWebSocketMessage = z.infer<typeof ClientWebSocketMessageSchema>;

const ServerEnvelopeSchema = z.object({
  version: z.literal(1),
  eventId: UuidSchema,
  occurredAt: TimestampSchema,
});

export const ConnectionReadyMessageSchema = ServerEnvelopeSchema.extend({
  type: z.literal('connection.ready'),
  connectionId: UuidSchema,
  resumeToken: OpaqueTokenSchema,
});

export const RoundSnapshotMessageSchema = ServerEnvelopeSchema.extend({
  type: z.literal('round.snapshot'),
  state: RoundStateSchema,
});

export const ParticipantChangedMessageSchema = ServerEnvelopeSchema.extend({
  type: z.literal('participant.changed'),
  roundId: UuidSchema,
  state: ParticipantStateSchema,
  immunityEndsAt: TimestampSchema.nullable(),
  incubationEndsAt: TimestampSchema.nullable(),
  revision: NonNegativeIntegerSchema,
});

export const ProximityNearbyMessageSchema = ServerEnvelopeSchema.extend({
  type: z.literal('proximity.nearby'),
  roundId: UuidSchema,
  proximityToken: OpaqueTokenSchema.nullable(),
  threat: z.boolean(),
  expiresAt: TimestampSchema,
});

export const InfectionChangedMessageSchema = ServerEnvelopeSchema.extend({
  type: z.enum(['infection.started', 'infection.reversed', 'infection.confirmed']),
  roundId: UuidSchema,
  infectionAttemptId: UuidSchema,
  reversalDeadline: TimestampSchema,
  resolvedAt: TimestampSchema.nullable(),
});

export const RoundEndedMessageSchema = ServerEnvelopeSchema.extend({
  type: z.literal('round.ended'),
  roundId: UuidSchema,
  winnerPlayerId: UuidSchema.nullable(),
  winningSide: WinningSideSchema.nullable().optional(),
  revision: NonNegativeIntegerSchema,
});

export const RoundFinalStandStartedMessageSchema = ServerEnvelopeSchema.extend({
  type: z.literal('round.final_stand_started'),
  roundId: UuidSchema,
  survivorPlayerId: UuidSchema,
  finalStandStartedAt: TimestampSchema,
  finalStandEndsAt: TimestampSchema,
  safetyEndsAt: TimestampSchema,
  revision: NonNegativeIntegerSchema,
});

export const ServerErrorMessageSchema = ServerEnvelopeSchema.extend({
  type: z.literal('error'),
  requestId: z.string().min(1).max(128).nullable(),
  code: ErrorCodeSchema,
  message: z.string().min(1).max(500),
  retryable: z.boolean(),
});

export const ServerWebSocketMessageSchema = z.discriminatedUnion('type', [
  ConnectionReadyMessageSchema,
  RoundSnapshotMessageSchema,
  ParticipantChangedMessageSchema,
  ProximityNearbyMessageSchema,
  InfectionChangedMessageSchema,
  RoundEndedMessageSchema,
  ServerErrorMessageSchema,
]);
export type ServerWebSocketMessage = z.infer<typeof ServerWebSocketMessageSchema>;

export const OfficePilotServerWebSocketMessageSchema = z.discriminatedUnion('type', [
  ConnectionReadyMessageSchema,
  RoundSnapshotMessageSchema,
  ParticipantChangedMessageSchema,
  ProximityNearbyMessageSchema,
  InfectionChangedMessageSchema,
  RoundFinalStandStartedMessageSchema,
  RoundEndedMessageSchema,
  ServerErrorMessageSchema,
]);
export type OfficePilotServerWebSocketMessage = z.infer<
  typeof OfficePilotServerWebSocketMessageSchema
>;
