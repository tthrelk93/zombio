import { z } from 'zod';

import { TimestampSchema, UuidSchema, WinningSideSchema } from './common';

const PushEnvelopeSchema = z.object({
  version: z.literal(1),
  notificationId: UuidSchema,
  roundId: UuidSchema,
});

export const RoundStartingPushSchema = PushEnvelopeSchema.extend({
  type: z.literal('round.starting'),
  startsAt: TimestampSchema,
});

export const RoundStartedPushSchema = PushEnvelopeSchema.extend({
  type: z.literal('round.started'),
  safetyEndsAt: TimestampSchema.optional(),
});

export const NearbyZombiePushSchema = PushEnvelopeSchema.extend({
  type: z.literal('proximity.nearby_zombie'),
  observedAt: TimestampSchema,
  expiresAt: TimestampSchema,
});

export const InfectionStartedPushSchema = PushEnvelopeSchema.extend({
  type: z.literal('infection.started'),
  infectionAttemptId: UuidSchema,
  reversalDeadline: TimestampSchema,
});

export const InfectionResolvedPushSchema = PushEnvelopeSchema.extend({
  type: z.enum(['infection.reversed', 'infection.confirmed']),
  infectionAttemptId: UuidSchema,
  resolvedAt: TimestampSchema,
});

export const IncubationCompletePushSchema = PushEnvelopeSchema.extend({
  type: z.literal('incubation.complete'),
  eligibleAt: TimestampSchema,
});

export const RoundEndedPushSchema = PushEnvelopeSchema.extend({
  type: z.literal('round.ended'),
  endedAt: TimestampSchema,
  outcome: z.enum(['winner', 'infected', 'canceled']),
  winningSide: WinningSideSchema.nullable().optional(),
  finalStandStartedAt: TimestampSchema.nullable().optional(),
  finalStandEndsAt: TimestampSchema.nullable().optional(),
  safetyEndsAt: TimestampSchema.optional(),
});

export const FinalStandStartedPushSchema = PushEnvelopeSchema.extend({
  type: z.literal('round.final_stand_started'),
  finalStandStartedAt: TimestampSchema,
  finalStandEndsAt: TimestampSchema,
  safetyEndsAt: TimestampSchema,
});

export const PushPayloadSchema = z.discriminatedUnion('type', [
  RoundStartingPushSchema,
  RoundStartedPushSchema,
  NearbyZombiePushSchema,
  InfectionStartedPushSchema,
  InfectionResolvedPushSchema,
  IncubationCompletePushSchema,
  RoundEndedPushSchema,
]);
export type PushPayload = z.infer<typeof PushPayloadSchema>;

export const OfficePilotPushPayloadSchema = z.discriminatedUnion('type', [
  RoundStartingPushSchema,
  RoundStartedPushSchema,
  NearbyZombiePushSchema,
  InfectionStartedPushSchema,
  InfectionResolvedPushSchema,
  IncubationCompletePushSchema,
  FinalStandStartedPushSchema,
  RoundEndedPushSchema,
]);
export type OfficePilotPushPayload = z.infer<typeof OfficePilotPushPayloadSchema>;
