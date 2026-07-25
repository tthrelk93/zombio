import { z } from 'zod';
import { LIMITS } from './constants.js';

const uuid = () => z.string().uuid();

export const AccountIdSchema = uuid().brand<'AccountId'>();
export const DeviceIdSchema = uuid().brand<'DeviceId'>();
export const RoundIdSchema = uuid().brand<'RoundId'>();
export const ParticipantIdSchema = uuid().brand<'ParticipantId'>();
export const InfectionIdSchema = uuid().brand<'InfectionId'>();
export const ProximityGrantIdSchema = uuid().brand<'ProximityGrantId'>();
export const ReportIdSchema = uuid().brand<'ReportId'>();
export const NotificationIdSchema = uuid().brand<'NotificationId'>();
export const CommandIdSchema = uuid().brand<'CommandId'>();
export const RequestIdSchema = z
  .string()
  .min(1)
  .max(LIMITS.requestIdMaximumCharacters);
export const TimestampSchema = z.string().datetime({ offset: true });

export type AccountId = z.infer<typeof AccountIdSchema>;
export type DeviceId = z.infer<typeof DeviceIdSchema>;
export type RoundId = z.infer<typeof RoundIdSchema>;
export type ParticipantId = z.infer<typeof ParticipantIdSchema>;
export type InfectionId = z.infer<typeof InfectionIdSchema>;
export type ProximityGrantId = z.infer<typeof ProximityGrantIdSchema>;
export type CommandId = z.infer<typeof CommandIdSchema>;

export const AccountStatusSchema = z.enum(['active', 'suspended', 'deleted']);
export const RoundStatusSchema = z.enum([
  'draft',
  'scheduled',
  'active',
  'completed',
  'cancelled',
]);
export const ParticipantRoleSchema = z.enum(['survivor', 'zombie']);
export const ParticipantStatusSchema = z.enum([
  'joined',
  'active',
  'eliminated',
  'withdrawn',
  'disqualified',
]);
export const InfectionStatusSchema = z.enum([
  'pending',
  'reversed',
  'completed',
  'cancelled',
]);

export const AccountSchema = z
  .object({
    id: AccountIdSchema,
    handle: z
      .string()
      .min(LIMITS.handleMinimumCharacters)
      .max(LIMITS.handleMaximumCharacters)
      .regex(/^[a-z0-9_]+$/),
    displayName: z.string().min(1).max(LIMITS.displayNameMaximumCharacters),
    status: AccountStatusSchema,
    createdAt: TimestampSchema,
  })
  .strict();

export const RoundRulesSchema = z
  .object({
    proximityDistanceMeters: z.number().positive(),
    infectionReversalWindowMs: z.number().int().positive(),
    reversalImmunityDurationMs: z.number().int().positive(),
    zombieIncubationDurationMs: z.number().int().positive(),
  })
  .strict();

export const RoundSummarySchema = z
  .object({
    id: RoundIdSchema,
    name: z.string().min(1).max(100),
    status: RoundStatusSchema,
    startsAt: TimestampSchema.nullable(),
    endedAt: TimestampSchema.nullable(),
    participantCount: z.number().int().nonnegative(),
    survivorCount: z.number().int().nonnegative(),
    rules: RoundRulesSchema,
  })
  .strict();

export const ParticipantSchema = z
  .object({
    id: ParticipantIdSchema,
    roundId: RoundIdSchema,
    accountId: AccountIdSchema,
    handle: z.string().min(1).max(LIMITS.handleMaximumCharacters),
    role: ParticipantRoleSchema,
    status: ParticipantStatusSchema,
    joinedAt: TimestampSchema,
    infectedAt: TimestampSchema.nullable(),
    canInfectAt: TimestampSchema.nullable(),
    immuneUntil: TimestampSchema.nullable(),
  })
  .strict();

export const InfectionSchema = z
  .object({
    id: InfectionIdSchema,
    roundId: RoundIdSchema,
    attackerParticipantId: ParticipantIdSchema,
    targetParticipantId: ParticipantIdSchema,
    status: InfectionStatusSchema,
    attemptedAt: TimestampSchema,
    reversalDeadlineAt: TimestampSchema,
    resolvedAt: TimestampSchema.nullable(),
    immuneUntil: TimestampSchema.nullable(),
    canInfectAt: TimestampSchema.nullable(),
  })
  .strict();

export const ProximityGrantSchema = z
  .object({
    id: ProximityGrantIdSchema,
    roundId: RoundIdSchema,
    actorParticipantId: ParticipantIdSchema,
    targetParticipantId: ParticipantIdSchema,
    expiresAt: TimestampSchema,
    token: z.string().min(32).max(2_048),
  })
  .strict();

// This is the only public contract containing coordinates. It is accepted only by
// the transient location ingress and must never be logged, persisted, pushed, or
// included in an admin response.
export const PreciseLocationSampleSchema = z
  .object({
    capturedAt: TimestampSchema,
    latitudeDegrees: z.number().min(-90).max(90),
    longitudeDegrees: z.number().min(-180).max(180),
    horizontalAccuracyMeters: z.number().nonnegative().max(1_000),
    sequence: z.number().int().nonnegative(),
  })
  .strict();

export type Account = z.infer<typeof AccountSchema>;
export type RoundSummary = z.infer<typeof RoundSummarySchema>;
export type Participant = z.infer<typeof ParticipantSchema>;
export type Infection = z.infer<typeof InfectionSchema>;
export type ProximityGrant = z.infer<typeof ProximityGrantSchema>;
export type PreciseLocationSample = z.infer<typeof PreciseLocationSampleSchema>;
