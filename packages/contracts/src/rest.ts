import { z } from 'zod';
import { LIMITS } from './constants.js';
import { ApiErrorSchema } from './errors.js';
import {
  AccountIdSchema,
  AccountSchema,
  DeviceIdSchema,
  InfectionIdSchema,
  InfectionSchema,
  ParticipantIdSchema,
  ParticipantSchema,
  PreciseLocationSampleSchema,
  ProximityGrantIdSchema,
  ProximityGrantSchema,
  ReportIdSchema,
  RoundIdSchema,
  RoundSummarySchema,
  TimestampSchema,
} from './models.js';

export const REST_ROUTES_V1 = Object.freeze({
  health: { method: 'GET', path: '/healthz' },
  ready: { method: 'GET', path: '/readyz' },
  signUp: { method: 'POST', path: '/api/v1/auth/sign-up' },
  signIn: { method: 'POST', path: '/api/v1/auth/sign-in' },
  refreshSession: { method: 'POST', path: '/api/v1/auth/refresh' },
  signOut: { method: 'POST', path: '/api/v1/auth/sign-out' },
  getMe: { method: 'GET', path: '/api/v1/me' },
  updateMe: { method: 'PATCH', path: '/api/v1/me' },
  listRounds: { method: 'GET', path: '/api/v1/rounds' },
  getRound: { method: 'GET', path: '/api/v1/rounds/:roundId' },
  joinRound: { method: 'POST', path: '/api/v1/rounds/:roundId/join' },
  leaveRound: { method: 'POST', path: '/api/v1/rounds/:roundId/leave' },
  getParticipant: {
    method: 'GET',
    path: '/api/v1/rounds/:roundId/participants/:participantId',
  },
  submitLocation: { method: 'POST', path: '/api/v1/location-samples' },
  listNearbyThreats: { method: 'GET', path: '/api/v1/nearby-threats' },
  beginInfection: { method: 'POST', path: '/api/v1/infections' },
  getInfection: { method: 'GET', path: '/api/v1/infections/:infectionId' },
  reverseInfection: {
    method: 'POST',
    path: '/api/v1/infections/:infectionId/reverse',
  },
  registerDevice: { method: 'PUT', path: '/api/v1/devices/:deviceId' },
  unregisterDevice: { method: 'DELETE', path: '/api/v1/devices/:deviceId' },
  createReport: { method: 'POST', path: '/api/v1/reports' },
});

export const IdempotencyHeadersSchema = z
  .object({
    'idempotency-key': z.string().uuid(),
  })
  .strict();

export const SignUpRequestSchema = z
  .object({
    email: z.string().email().max(320),
    password: z.string().min(LIMITS.passwordMinimumCharacters).max(200),
    handle: z
      .string()
      .min(LIMITS.handleMinimumCharacters)
      .max(LIMITS.handleMaximumCharacters)
      .regex(/^[a-z0-9_]+$/),
    displayName: z.string().min(1).max(LIMITS.displayNameMaximumCharacters),
  })
  .strict();

export const SignInRequestSchema = z
  .object({
    email: z.string().email().max(320),
    password: z.string().min(1).max(200),
  })
  .strict();

export const SessionSchema = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    expiresAt: TimestampSchema,
    account: AccountSchema,
  })
  .strict();

export const RefreshSessionRequestSchema = z
  .object({ refreshToken: z.string().min(1) })
  .strict();

export const UpdateMeRequestSchema = z
  .object({
    displayName: z.string().min(1).max(LIMITS.displayNameMaximumCharacters),
  })
  .strict();

export const RoundParamsSchema = z.object({ roundId: RoundIdSchema }).strict();
export const ParticipantParamsSchema = z
  .object({ roundId: RoundIdSchema, participantId: ParticipantIdSchema })
  .strict();
export const InfectionParamsSchema = z
  .object({ infectionId: InfectionIdSchema })
  .strict();

export const ListRoundsQuerySchema = z
  .object({
    status: z.enum(['scheduled', 'active', 'completed']).optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const JoinRoundRequestSchema = z.object({}).strict();
export const LeaveRoundRequestSchema = z
  .object({ reason: z.enum(['player_request', 'safety', 'technical']) })
  .strict();

export const SubmitLocationRequestSchema = z
  .object({
    roundId: RoundIdSchema,
    participantId: ParticipantIdSchema,
    sample: PreciseLocationSampleSchema,
  })
  .strict();

export const SubmitLocationResponseSchema = z
  .object({
    acceptedAt: TimestampSchema,
    nextSampleNotBefore: TimestampSchema,
  })
  .strict();

export const NearbyThreatSchema = z
  .object({
    threatParticipantId: ParticipantIdSchema,
    proximityGrant: ProximityGrantSchema,
    firstObservedAt: TimestampSchema,
    lastObservedAt: TimestampSchema,
  })
  .strict();

export const BeginInfectionRequestSchema = z
  .object({
    roundId: RoundIdSchema,
    attackerParticipantId: ParticipantIdSchema,
    targetParticipantId: ParticipantIdSchema,
    proximityGrantId: ProximityGrantIdSchema,
    proximityGrantToken: z.string().min(32).max(2_048),
  })
  .strict();

export const ReverseInfectionRequestSchema = z
  .object({ participantId: ParticipantIdSchema })
  .strict();

export const RegisterDeviceRequestSchema = z
  .object({
    platform: z.enum(['ios', 'android']),
    pushToken: z.string().min(1).max(4_096),
    appVersion: z.string().min(1).max(50),
    locale: z.string().min(2).max(35),
  })
  .strict();

export const DeviceParamsSchema = z
  .object({ deviceId: DeviceIdSchema })
  .strict();

export const CreateReportRequestSchema = z
  .object({
    roundId: RoundIdSchema.nullable(),
    reportedAccountId: AccountIdSchema.nullable(),
    category: z.enum([
      'harassment',
      'stalking',
      'unsafe_play',
      'location_spoofing',
      'cheating',
      'other',
    ]),
    description: z.string().min(1).max(LIMITS.reportTextMaximumCharacters),
  })
  .strict();

export const ReportReceiptSchema = z
  .object({ id: ReportIdSchema, createdAt: TimestampSchema })
  .strict();

export const HealthResponseSchema = z
  .object({ status: z.literal('ok'), apiVersion: z.literal(1) })
  .strict();

export const AcknowledgementSchema = z
  .object({ accepted: z.literal(true) })
  .strict();

export const NearbyThreatsQuerySchema = z
  .object({
    roundId: RoundIdSchema,
    participantId: ParticipantIdSchema,
  })
  .strict();

export const DeviceRegistrationSchema = z
  .object({
    id: DeviceIdSchema,
    platform: z.enum(['ios', 'android']),
    appVersion: z.string().min(1).max(50),
    locale: z.string().min(2).max(35),
    registeredAt: TimestampSchema,
  })
  .strict();

export const CursorPageSchema = <T extends z.ZodType>(item: T) =>
  z
    .object({
      items: z.array(item),
      nextCursor: z.string().nullable(),
    })
    .strict();

export const RestSchemasV1 = Object.freeze({
  error: ApiErrorSchema,
  signUpRequest: SignUpRequestSchema,
  signInRequest: SignInRequestSchema,
  session: SessionSchema,
  account: AccountSchema,
  round: RoundSummarySchema,
  rounds: CursorPageSchema(RoundSummarySchema),
  participant: ParticipantSchema,
  locationRequest: SubmitLocationRequestSchema,
  locationResponse: SubmitLocationResponseSchema,
  nearbyThreats: z.array(NearbyThreatSchema),
  beginInfectionRequest: BeginInfectionRequestSchema,
  infection: InfectionSchema,
  registerDeviceRequest: RegisterDeviceRequestSchema,
  reportRequest: CreateReportRequestSchema,
  reportReceipt: ReportReceiptSchema,
});

// Each endpoint binds its method and path to the runtime schemas used at every
// HTTP boundary. An omitted request member means that surface does not exist on
// that endpoint; it must not be inferred by an implementation.
export const REST_CONTRACTS_V1 = Object.freeze({
  health: {
    ...REST_ROUTES_V1.health,
    response: HealthResponseSchema,
    error: ApiErrorSchema,
  },
  ready: {
    ...REST_ROUTES_V1.ready,
    response: HealthResponseSchema,
    error: ApiErrorSchema,
  },
  signUp: {
    ...REST_ROUTES_V1.signUp,
    body: SignUpRequestSchema,
    response: SessionSchema,
    error: ApiErrorSchema,
  },
  signIn: {
    ...REST_ROUTES_V1.signIn,
    body: SignInRequestSchema,
    response: SessionSchema,
    error: ApiErrorSchema,
  },
  refreshSession: {
    ...REST_ROUTES_V1.refreshSession,
    body: RefreshSessionRequestSchema,
    response: SessionSchema,
    error: ApiErrorSchema,
  },
  signOut: {
    ...REST_ROUTES_V1.signOut,
    body: RefreshSessionRequestSchema,
    response: AcknowledgementSchema,
    error: ApiErrorSchema,
  },
  getMe: {
    ...REST_ROUTES_V1.getMe,
    response: AccountSchema,
    error: ApiErrorSchema,
  },
  updateMe: {
    ...REST_ROUTES_V1.updateMe,
    body: UpdateMeRequestSchema,
    response: AccountSchema,
    error: ApiErrorSchema,
  },
  listRounds: {
    ...REST_ROUTES_V1.listRounds,
    query: ListRoundsQuerySchema,
    response: CursorPageSchema(RoundSummarySchema),
    error: ApiErrorSchema,
  },
  getRound: {
    ...REST_ROUTES_V1.getRound,
    params: RoundParamsSchema,
    response: RoundSummarySchema,
    error: ApiErrorSchema,
  },
  joinRound: {
    ...REST_ROUTES_V1.joinRound,
    params: RoundParamsSchema,
    headers: IdempotencyHeadersSchema,
    body: JoinRoundRequestSchema,
    response: ParticipantSchema,
    error: ApiErrorSchema,
  },
  leaveRound: {
    ...REST_ROUTES_V1.leaveRound,
    params: RoundParamsSchema,
    headers: IdempotencyHeadersSchema,
    body: LeaveRoundRequestSchema,
    response: ParticipantSchema,
    error: ApiErrorSchema,
  },
  getParticipant: {
    ...REST_ROUTES_V1.getParticipant,
    params: ParticipantParamsSchema,
    response: ParticipantSchema,
    error: ApiErrorSchema,
  },
  submitLocation: {
    ...REST_ROUTES_V1.submitLocation,
    body: SubmitLocationRequestSchema,
    response: SubmitLocationResponseSchema,
    error: ApiErrorSchema,
    privacy: 'transient-memory-only' as const,
  },
  listNearbyThreats: {
    ...REST_ROUTES_V1.listNearbyThreats,
    query: NearbyThreatsQuerySchema,
    response: z.array(NearbyThreatSchema),
    error: ApiErrorSchema,
  },
  beginInfection: {
    ...REST_ROUTES_V1.beginInfection,
    headers: IdempotencyHeadersSchema,
    body: BeginInfectionRequestSchema,
    response: InfectionSchema,
    error: ApiErrorSchema,
  },
  getInfection: {
    ...REST_ROUTES_V1.getInfection,
    params: InfectionParamsSchema,
    response: InfectionSchema,
    error: ApiErrorSchema,
  },
  reverseInfection: {
    ...REST_ROUTES_V1.reverseInfection,
    params: InfectionParamsSchema,
    headers: IdempotencyHeadersSchema,
    body: ReverseInfectionRequestSchema,
    response: InfectionSchema,
    error: ApiErrorSchema,
  },
  registerDevice: {
    ...REST_ROUTES_V1.registerDevice,
    params: DeviceParamsSchema,
    body: RegisterDeviceRequestSchema,
    response: DeviceRegistrationSchema,
    error: ApiErrorSchema,
  },
  unregisterDevice: {
    ...REST_ROUTES_V1.unregisterDevice,
    params: DeviceParamsSchema,
    response: AcknowledgementSchema,
    error: ApiErrorSchema,
  },
  createReport: {
    ...REST_ROUTES_V1.createReport,
    headers: IdempotencyHeadersSchema,
    body: CreateReportRequestSchema,
    response: ReportReceiptSchema,
    error: ApiErrorSchema,
  },
});
