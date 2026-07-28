import { z } from 'zod';

import {
  DisplayNameSchema,
  EmailSchema,
  IdempotencyKeySchema,
  NonNegativeIntegerSchema,
  OpaqueTokenSchema,
  TimestampSchema,
  UuidSchema,
  WinningSideSchema,
} from './common';

export const PolicyVersionSchema = z.string().trim().min(1).max(32);

export const TermsPrivacyAcceptanceSchema = z.object({
  termsVersion: PolicyVersionSchema,
  privacyVersion: PolicyVersionSchema,
  acceptedAt: TimestampSchema,
});

export const LocationConsentInputSchema = z.object({
  acceptedAt: TimestampSchema,
});

export const SetLocationConsentRequestSchema = LocationConsentInputSchema.extend({
  privacyVersion: PolicyVersionSchema,
  idempotencyKey: IdempotencyKeySchema,
});

export const LocationConsentReceiptSchema = z.object({
  status: z.enum(['accepted', 'withdrawn']),
  recordedAt: TimestampSchema,
});

export const OfficePilotCreateAccountRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(12).max(256),
  displayName: DisplayNameSchema,
  legalAcceptance: TermsPrivacyAcceptanceSchema,
  locationConsent: LocationConsentInputSchema.nullable().default(null),
  adultEligibilityToken: OpaqueTokenSchema,
});

export const RuntimeEnvironmentSchema = z.enum(['development', 'staging', 'pilot']);

export const PublicRuntimeConfigurationSchema = z.object({
  schemaVersion: z.literal(1),
  environment: RuntimeEnvironmentSchema,
  apiBaseUrl: z.url(),
  publicBaseUrl: z.url(),
  termsVersion: PolicyVersionSchema,
  privacyVersion: PolicyVersionSchema,
  termsUrl: z.url(),
  privacyUrl: z.url(),
  deletionUrl: z.url(),
  supportUrl: z.url(),
  safetyUrl: z.url(),
  joinUrl: z.url(),
  minimumSupportedAppVersion: z.string().trim().min(1).max(64),
});

export type PublicRuntimeConfiguration = z.infer<typeof PublicRuntimeConfigurationSchema>;

export const GeneralInviteCodeSchema = z.string().trim().min(24).max(128);

export const CreateGeneralInviteRequestSchema = z.object({
  expiresAt: TimestampSchema,
  maximumUses: z.number().int().min(1).max(25),
  idempotencyKey: IdempotencyKeySchema,
});

export const GeneralInviteSchema = z.object({
  id: UuidSchema,
  roundId: UuidSchema,
  maximumUses: z.number().int().min(1).max(25),
  useCount: NonNegativeIntegerSchema,
  expiresAt: TimestampSchema,
  revokedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});

export const GeneralInvitePageSchema = z.object({
  invites: z.array(GeneralInviteSchema).max(100),
});

export const GeneralInviteCreatedSchema = GeneralInviteSchema.extend({
  code: GeneralInviteCodeSchema,
  shareUrl: z.url(),
}).refine(
  ({ code, shareUrl }) => {
    const url = new URL(shareUrl);
    return url.hash.includes(code) && !url.search.includes(code);
  },
  { message: 'The invite code must appear only in the share URL fragment', path: ['shareUrl'] },
);

export const RevokeGeneralInviteRequestSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

export const RoundReadinessSchema = z.object({
  eligible: NonNegativeIntegerSchema,
  joined: NonNegativeIntegerSchema,
  pushReady: NonNegativeIntegerSchema,
  forfeited: NonNegativeIntegerSchema,
  total: NonNegativeIntegerSchema,
});

export const RoundRosterMemberSchema = z.object({
  playerId: UuidSchema,
  displayName: DisplayNameSchema,
});

export const RoundRosterSchema = z.object({
  roundId: UuidSchema,
  members: z.array(RoundRosterMemberSchema).max(25),
});

export const FinalStandStateSchema = z.object({
  roundId: UuidSchema,
  survivorPlayerId: UuidSchema,
  startedAt: TimestampSchema,
  endsAt: TimestampSchema,
});

export const RoundOutcomeSchema = z.object({
  roundId: UuidSchema,
  winningSide: WinningSideSchema.nullable(),
  winnerPlayerId: UuidSchema.nullable(),
  endedAt: TimestampSchema,
  reason: z.enum(['final_stand', 'safety_cutoff', 'operator_cancellation']),
});

export const PublicDeletionRequestSchema = z.object({
  email: EmailSchema,
});

export const PublicDeletionRequestReceiptSchema = z.object({
  accepted: z.literal(true),
});

export const PublicDeletionVerificationSchema = z.object({
  token: OpaqueTokenSchema,
  confirmation: z.literal('DELETE'),
});

export const PublicDeletionCompletionSchema = z.object({
  accepted: z.literal(true),
  requestedAt: TimestampSchema,
});

export const MaintenanceCommandSchema = z.enum([
  'deletions',
  'sessions',
  'idempotency-records',
  'notifications',
  'deletion-receipts',
  'round-records',
  'abuse-reports',
  'security-audits',
]);

export type MaintenanceCommand = z.infer<typeof MaintenanceCommandSchema>;

export const GitCommitSchema = z.string().regex(/^[0-9a-f]{40}$/u);

export const PilotRedisDeploymentSchema = z.object({
  role: z.enum(['location', 'runtime']),
  appendOnly: z.literal(false),
  snapshotSchedule: z.literal(''),
  persistentDisk: z.literal(false),
});

export const OfficePilotDeploymentContractSchema = z.object({
  region: z.literal('oregon'),
  commitSha: GitCommitSchema,
  apiOrigin: z.url(),
  adminOrigin: z.url(),
  publicOrigin: z.url(),
  automaticDeployment: z.literal(false),
  apiRunsMigrations: z.literal(false),
  redis: z.tuple([
    PilotRedisDeploymentSchema.extend({ role: z.literal('location') }),
    PilotRedisDeploymentSchema.extend({ role: z.literal('runtime') }),
  ]),
});

export const PilotServiceReadinessSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  database: z.enum(['ready', 'not_ready']),
  locationRedis: z.enum(['ready', 'not_ready']),
  runtimeRedis: z.enum(['ready', 'not_ready']),
  checkedAt: TimestampSchema,
});
