import { z } from 'zod';

import {
  AccountStatusSchema,
  DisplayNameSchema,
  EmailSchema,
  HealthSchema,
  IdempotencyKeySchema,
  InfectionStatusSchema,
  NonNegativeIntegerSchema,
  OpaqueTokenSchema,
  PageInfoSchema,
  ParticipantStateSchema,
  PlatformSchema,
  RoundStatusSchema,
  TimestampSchema,
  UuidSchema,
} from './common';

export const ConsentSchema = z.object({
  termsVersion: z.string().min(1).max(32),
  privacyVersion: z.string().min(1).max(32),
  locationProcessingAcceptedAt: TimestampSchema,
});

export const CreateAccountRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(12).max(256),
  displayName: DisplayNameSchema,
  consent: ConsentSchema,
});

export const AccountSchema = z.object({
  id: UuidSchema,
  email: EmailSchema,
  displayName: DisplayNameSchema,
  status: AccountStatusSchema,
  createdAt: TimestampSchema,
});

export const UpdateAccountRequestSchema = z.object({
  displayName: DisplayNameSchema.optional(),
});

export const CreateSessionRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(256),
  deviceId: UuidSchema,
});

export const RefreshSessionRequestSchema = z.object({
  refreshToken: OpaqueTokenSchema,
});

export const TokenSetSchema = z.object({
  accessToken: OpaqueTokenSchema,
  accessExpiresAt: TimestampSchema,
  refreshToken: OpaqueTokenSchema,
  refreshExpiresAt: TimestampSchema,
});

export const DeviceRegistrationRequestSchema = z.object({
  deviceId: UuidSchema,
  platform: PlatformSchema,
  pushToken: z.string().min(16).max(4096),
  appVersion: z.string().min(1).max(64),
  locale: z.string().min(2).max(35),
  timeZone: z.string().min(1).max(100),
});

export const DeviceRegistrationSchema = z.object({
  deviceId: UuidSchema,
  platform: PlatformSchema,
  registeredAt: TimestampSchema,
});

export const RoundSummarySchema = z.object({
  id: UuidSchema,
  name: z.string().min(1).max(100),
  status: RoundStatusSchema,
  startsAt: TimestampSchema,
  endedAt: TimestampSchema.nullable(),
  participantCount: NonNegativeIntegerSchema,
  survivorCount: NonNegativeIntegerSchema,
  zombieCount: NonNegativeIntegerSchema,
});

export const RoundListSchema = z.object({
  rounds: z.array(RoundSummarySchema),
  page: PageInfoSchema,
});

export const JoinRoundRequestSchema = z.object({
  idempotencyKey: IdempotencyKeySchema,
});

export const ParticipantSchema = z.object({
  roundId: UuidSchema,
  playerId: UuidSchema,
  state: ParticipantStateSchema,
  joinedAt: TimestampSchema,
  immunityEndsAt: TimestampSchema.nullable(),
  incubationEndsAt: TimestampSchema.nullable(),
  infectionAttemptId: UuidSchema.nullable(),
  revision: NonNegativeIntegerSchema,
});

export const RoundStateSchema = z.object({
  round: RoundSummarySchema,
  self: ParticipantSchema.nullable(),
  winnerPlayerId: UuidSchema.nullable(),
  revision: NonNegativeIntegerSchema,
});

export const LocationSampleRequestSchema = z.object({
  capturedAt: TimestampSchema,
  sequence: NonNegativeIntegerSchema,
  latitudeDegrees: z.number().min(-90).max(90),
  longitudeDegrees: z.number().min(-180).max(180),
  horizontalAccuracyMeters: z.number().positive().max(10_000),
  speedMetersPerSecond: z.number().nonnegative().max(150).nullable(),
  isBackground: z.boolean(),
});

export const LocationSampleReceiptSchema = z.object({
  accepted: z.boolean(),
  sequence: NonNegativeIntegerSchema,
  transientExpiresAt: TimestampSchema,
});

export const NearbyTargetSchema = z.object({
  proximityToken: OpaqueTokenSchema,
  expiresAt: TimestampSchema,
});

export const NearbyTargetsSchema = z.object({
  targets: z.array(NearbyTargetSchema),
  observedAt: TimestampSchema,
});

export const StartInfectionRequestSchema = z.object({
  proximityToken: OpaqueTokenSchema,
  idempotencyKey: IdempotencyKeySchema,
});

export const InfectionAttemptSchema = z.object({
  id: UuidSchema,
  roundId: UuidSchema,
  status: InfectionStatusSchema,
  attemptedAt: TimestampSchema,
  reversalDeadline: TimestampSchema,
  reversedAt: TimestampSchema.nullable(),
  confirmedAt: TimestampSchema.nullable(),
});

export const ReverseInfectionRequestSchema = z.object({
  idempotencyKey: IdempotencyKeySchema,
});

export const ReportPlayerRequestSchema = z.object({
  reportedPlayerId: UuidSchema,
  roundId: UuidSchema.nullable(),
  category: z.enum(['harassment', 'unsafe_behavior', 'cheating', 'inappropriate_name', 'other']),
  description: z.string().trim().min(1).max(2000),
  idempotencyKey: IdempotencyKeySchema,
});

export const AbuseReportReceiptSchema = z.object({
  reportId: UuidSchema,
  receivedAt: TimestampSchema,
});

export const DeleteAccountRequestSchema = z.object({
  confirmation: z.literal('DELETE'),
});

export const DeleteAccountReceiptSchema = z.object({
  requestedAt: TimestampSchema,
  effectiveAt: TimestampSchema,
});

export const DevicePathParamsSchema = z.object({ deviceId: UuidSchema });
export const RoundPathParamsSchema = z.object({ roundId: UuidSchema });
export const InfectionAttemptPathParamsSchema = z.object({ attemptId: UuidSchema });
export const RoundListQuerySchema = z.object({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: RoundStatusSchema.optional(),
});
export const EmptyResponseSchema = z.null();

export const REST_ROUTES = {
  health: { method: 'GET', path: '/health', response: HealthSchema },
  createAccount: {
    method: 'POST',
    path: '/api/v1/accounts',
    body: CreateAccountRequestSchema,
    response: AccountSchema,
  },
  getMe: { method: 'GET', path: '/api/v1/me', response: AccountSchema },
  updateMe: {
    method: 'PATCH',
    path: '/api/v1/me',
    body: UpdateAccountRequestSchema,
    response: AccountSchema,
  },
  deleteMe: {
    method: 'POST',
    path: '/api/v1/me/deletion-requests',
    body: DeleteAccountRequestSchema,
    response: DeleteAccountReceiptSchema,
  },
  createSession: {
    method: 'POST',
    path: '/api/v1/sessions',
    body: CreateSessionRequestSchema,
    response: TokenSetSchema,
  },
  refreshSession: {
    method: 'POST',
    path: '/api/v1/sessions/refresh',
    body: RefreshSessionRequestSchema,
    response: TokenSetSchema,
  },
  deleteSession: {
    method: 'DELETE',
    path: '/api/v1/sessions/current',
    response: EmptyResponseSchema,
  },
  registerDevice: {
    method: 'PUT',
    path: '/api/v1/devices/:deviceId',
    params: DevicePathParamsSchema,
    body: DeviceRegistrationRequestSchema,
    response: DeviceRegistrationSchema,
  },
  listRounds: {
    method: 'GET',
    path: '/api/v1/rounds',
    query: RoundListQuerySchema,
    response: RoundListSchema,
  },
  getRound: {
    method: 'GET',
    path: '/api/v1/rounds/:roundId',
    params: RoundPathParamsSchema,
    response: RoundStateSchema,
  },
  joinRound: {
    method: 'POST',
    path: '/api/v1/rounds/:roundId/participants',
    params: RoundPathParamsSchema,
    body: JoinRoundRequestSchema,
    response: ParticipantSchema,
  },
  submitLocation: {
    method: 'POST',
    path: '/api/v1/rounds/:roundId/location-samples',
    params: RoundPathParamsSchema,
    body: LocationSampleRequestSchema,
    response: LocationSampleReceiptSchema,
  },
  listNearbyTargets: {
    method: 'GET',
    path: '/api/v1/rounds/:roundId/nearby-targets',
    params: RoundPathParamsSchema,
    response: NearbyTargetsSchema,
  },
  startInfection: {
    method: 'POST',
    path: '/api/v1/rounds/:roundId/infection-attempts',
    params: RoundPathParamsSchema,
    body: StartInfectionRequestSchema,
    response: InfectionAttemptSchema,
  },
  reverseInfection: {
    method: 'POST',
    path: '/api/v1/infection-attempts/:attemptId/reversal',
    params: InfectionAttemptPathParamsSchema,
    body: ReverseInfectionRequestSchema,
    response: InfectionAttemptSchema,
  },
  reportPlayer: {
    method: 'POST',
    path: '/api/v1/abuse-reports',
    body: ReportPlayerRequestSchema,
    response: AbuseReportReceiptSchema,
  },
} as const;
