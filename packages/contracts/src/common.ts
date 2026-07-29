import { z } from 'zod';

export const UuidSchema = z.string().uuid();
export const TimestampSchema = z.string().datetime({ offset: true });
export const EmailSchema = z.string().email().max(320);
export const DisplayNameSchema = z.string().trim().min(2).max(40);
export const IdempotencyKeySchema = z.string().min(16).max(128);
export const OpaqueTokenSchema = z.string().min(24).max(2048);
export const PositiveIntegerSchema = z.number().int().positive();
export const NonNegativeIntegerSchema = z.number().int().nonnegative();

export const AccountStatusSchema = z.enum(['active', 'suspended', 'deletion_pending', 'deleted']);
export type AccountStatus = z.infer<typeof AccountStatusSchema>;

export const AdultEligibilityStatusSchema = z.enum(['unverified', 'eligible', 'ineligible']);
export type AdultEligibilityStatus = z.infer<typeof AdultEligibilityStatusSchema>;

export const RoundStatusSchema = z.enum(['scheduled', 'active', 'completed', 'canceled']);
export type RoundStatus = z.infer<typeof RoundStatusSchema>;

export const WinningSideSchema = z.enum(['humans', 'zombies']);
export type WinningSide = z.infer<typeof WinningSideSchema>;

export const ParticipantStateSchema = z.enum([
  'survivor',
  'infection_pending',
  'zombie_incubating',
  'zombie_active',
]);
export type ParticipantState = z.infer<typeof ParticipantStateSchema>;

export const InfectionStatusSchema = z.enum(['pending', 'reversed', 'confirmed', 'canceled']);
export type InfectionStatus = z.infer<typeof InfectionStatusSchema>;

export const PlatformSchema = z.enum(['ios', 'android']);
export type Platform = z.infer<typeof PlatformSchema>;

export const HealthSchema = z.object({
  status: z.literal('ok'),
  version: z.string().min(1),
  time: TimestampSchema,
});

export const PageRequestSchema = z.object({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const PageInfoSchema = z.object({
  nextCursor: z.string().min(1).max(512).nullable(),
});
