import { z } from 'zod';
import { InfectionIdSchema, RoundIdSchema, TimestampSchema } from './models.js';

const pushBase = {
  notificationId: z.string().uuid(),
  occurredAt: TimestampSchema,
  roundId: RoundIdSchema,
};

// Push payloads deliberately contain identifiers and state transitions only.
// They never identify another player's position or give movement hints.
export const PushPayloadSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...pushBase,
      type: z.literal('round.started'),
    })
    .strict(),
  z
    .object({
      ...pushBase,
      type: z.literal('nearby-zombie'),
    })
    .strict(),
  z
    .object({
      ...pushBase,
      type: z.literal('infection.pending'),
      infectionId: InfectionIdSchema,
      reversalDeadlineAt: TimestampSchema,
    })
    .strict(),
  z
    .object({
      ...pushBase,
      type: z.literal('infection.reversed'),
      infectionId: InfectionIdSchema,
    })
    .strict(),
  z
    .object({
      ...pushBase,
      type: z.literal('infection.completed'),
      infectionId: InfectionIdSchema,
      canInfectAt: TimestampSchema,
    })
    .strict(),
  z
    .object({
      ...pushBase,
      type: z.literal('round.completed'),
      outcome: z.enum(['winner', 'infected', 'withdrawn']),
    })
    .strict(),
]);

export type PushPayload = z.infer<typeof PushPayloadSchema>;
