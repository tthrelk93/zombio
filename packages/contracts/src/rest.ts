import { z } from 'zod';

import {
  AccountStatusSchema,
  AdultEligibilityStatusSchema,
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
  WinningSideSchema,
} from './common';
import {
  PublicDeletionCompletionSchema,
  PublicDeletionRequestReceiptSchema,
  PublicDeletionRequestSchema,
  PublicDeletionVerificationSchema,
  PublicRuntimeConfigurationSchema,
  RoundRosterSchema,
  LocationConsentReceiptSchema,
  OfficePilotCreateAccountRequestSchema,
  SetLocationConsentRequestSchema,
} from './pilot';

export const ConsentSchema = z.object({
  termsVersion: z.string().min(1).max(32),
  privacyVersion: z.string().min(1).max(32),
  locationProcessingAcceptedAt: TimestampSchema,
});

export const PreRegistrationEligibilityProofRequestSchema = z.object({
  dateOfBirth: z.iso.date(),
});

export const PreRegistrationEligibilityProofResponseSchema = z.object({
  adultEligibilityToken: OpaqueTokenSchema,
  expiresAt: TimestampSchema,
});

export const CreateAccountRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(12).max(256),
  displayName: DisplayNameSchema,
  consent: ConsentSchema,
  adultEligibilityToken: OpaqueTokenSchema,
});

export const AccountSchema = z.object({
  id: UuidSchema,
  email: EmailSchema,
  displayName: DisplayNameSchema,
  status: AccountStatusSchema,
  adultEligibility: AdultEligibilityStatusSchema,
  createdAt: TimestampSchema,
});

export const SetAdultEligibilityRequestSchema = z.object({
  isAdult: z.boolean(),
  policyVersion: z.string().min(1).max(32),
  attestedAt: TimestampSchema,
});

export const AdultEligibilityReceiptSchema = z.object({
  status: AdultEligibilityStatusSchema,
  policyVersion: z.string().min(1).max(32),
  recordedAt: TimestampSchema,
});

export const WithdrawConsentRequestSchema = z.object({
  consent: z.enum(['terms', 'privacy', 'location_processing']),
  reason: z.string().trim().min(1).max(500).optional(),
  idempotencyKey: IdempotencyKeySchema,
});

export const ConsentWithdrawalReceiptSchema = z.object({
  consent: z.enum(['terms', 'privacy', 'location_processing']),
  withdrawnAt: TimestampSchema,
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

export const ExpoPushTokenSchema = z
  .string()
  .regex(/^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]+\]$/u)
  .max(4096);

export const OfficePilotDeviceRegistrationRequestSchema = DeviceRegistrationRequestSchema.extend({
  pushToken: ExpoPushTokenSchema,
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
  winningSide: WinningSideSchema.nullable().optional(),
  finalStandStartedAt: TimestampSchema.nullable().optional(),
  finalStandEndsAt: TimestampSchema.nullable().optional(),
  safetyEndsAt: TimestampSchema.nullable().optional(),
});

export const OfficePilotRoundSummarySchema = RoundSummarySchema.extend({
  winningSide: WinningSideSchema.nullable(),
  finalStandStartedAt: TimestampSchema.nullable(),
  finalStandEndsAt: TimestampSchema.nullable(),
  safetyEndsAt: TimestampSchema,
});

export const RoundListSchema = z.object({
  rounds: z.array(RoundSummarySchema),
  page: PageInfoSchema,
});

export const JoinRoundRequestSchema = z.object({
  inviteCode: z.string().trim().min(1).max(128),
  idempotencyKey: IdempotencyKeySchema,
});

export const CreateRoundInviteRequestSchema = z.object({
  inviteePlayerId: UuidSchema,
  expiresAt: TimestampSchema,
  idempotencyKey: IdempotencyKeySchema,
});

export const RoundInviteReceiptSchema = z.object({
  inviteId: UuidSchema,
  roundId: UuidSchema,
  inviteePlayerId: UuidSchema,
  expiresAt: TimestampSchema,
  createdAt: TimestampSchema,
});

export const ForfeitRoundRequestSchema = z.object({
  reason: z.enum(['player_request', 'safety', 'connectivity']),
  idempotencyKey: IdempotencyKeySchema,
});

export const RoundForfeitReceiptSchema = z.object({
  roundId: UuidSchema,
  playerId: UuidSchema,
  reason: z.enum(['player_request', 'safety', 'connectivity']),
  forfeitedAt: TimestampSchema,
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

export const OfficePilotRoundStateSchema = RoundStateSchema.extend({
  round: OfficePilotRoundSummarySchema,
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

export const CreateSafetyBlockRequestSchema = z.object({
  blockedPlayerId: UuidSchema,
  idempotencyKey: IdempotencyKeySchema,
});

export const SafetyBlockReceiptSchema = z.object({
  blockId: UuidSchema,
  blockerPlayerId: UuidSchema,
  blockedPlayerId: UuidSchema,
  createdAt: TimestampSchema,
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
  runtimeConfiguration: {
    method: 'GET',
    path: '/api/v1/runtime-configuration',
    authentication: 'none',
    response: PublicRuntimeConfigurationSchema,
  },
  requestPublicDeletion: {
    method: 'POST',
    path: '/api/v1/public/deletion-requests',
    authentication: 'none',
    body: PublicDeletionRequestSchema,
    response: PublicDeletionRequestReceiptSchema,
  },
  verifyPublicDeletion: {
    method: 'POST',
    path: '/api/v1/public/deletion-requests/verification',
    authentication: 'none',
    body: PublicDeletionVerificationSchema,
    response: PublicDeletionCompletionSchema,
  },
  createPreRegistrationEligibilityProof: {
    method: 'POST',
    path: '/api/v1/adult-eligibility-proofs',
    authentication: 'none',
    body: PreRegistrationEligibilityProofRequestSchema,
    response: PreRegistrationEligibilityProofResponseSchema,
  },
  createAccount: {
    method: 'POST',
    path: '/api/v1/accounts',
    body: OfficePilotCreateAccountRequestSchema,
    response: AccountSchema,
  },
  getMe: { method: 'GET', path: '/api/v1/me', response: AccountSchema },
  updateMe: {
    method: 'PATCH',
    path: '/api/v1/me',
    body: UpdateAccountRequestSchema,
    response: AccountSchema,
  },
  setAdultEligibility: {
    method: 'PUT',
    path: '/api/v1/me/adult-eligibility',
    body: SetAdultEligibilityRequestSchema,
    response: AdultEligibilityReceiptSchema,
  },
  withdrawConsent: {
    method: 'POST',
    path: '/api/v1/me/consent-withdrawals',
    body: WithdrawConsentRequestSchema,
    response: ConsentWithdrawalReceiptSchema,
  },
  setLocationConsent: {
    method: 'PUT',
    path: '/api/v1/me/location-consent',
    body: SetLocationConsentRequestSchema,
    response: LocationConsentReceiptSchema,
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
    body: OfficePilotDeviceRegistrationRequestSchema,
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
  getRoundRoster: {
    method: 'GET',
    path: '/api/v1/rounds/:roundId/roster',
    params: RoundPathParamsSchema,
    response: RoundRosterSchema,
  },
  joinRound: {
    method: 'POST',
    path: '/api/v1/rounds/:roundId/participants',
    params: RoundPathParamsSchema,
    body: JoinRoundRequestSchema,
    response: ParticipantSchema,
  },
  createRoundInvite: {
    method: 'POST',
    path: '/api/v1/rounds/:roundId/invites',
    params: RoundPathParamsSchema,
    body: CreateRoundInviteRequestSchema,
    response: RoundInviteReceiptSchema,
  },
  forfeitRound: {
    method: 'POST',
    path: '/api/v1/rounds/:roundId/forfeits',
    params: RoundPathParamsSchema,
    body: ForfeitRoundRequestSchema,
    response: RoundForfeitReceiptSchema,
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
  createSafetyBlock: {
    method: 'POST',
    path: '/api/v1/safety/blocks',
    body: CreateSafetyBlockRequestSchema,
    response: SafetyBlockReceiptSchema,
  },
} as const;
