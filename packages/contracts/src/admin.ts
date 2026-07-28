import { z } from 'zod';

import { GAME_RULES } from './constants';

import {
  AccountStatusSchema,
  NonNegativeIntegerSchema,
  PageInfoSchema,
  RoundStatusSchema,
  TimestampSchema,
  UuidSchema,
  WinningSideSchema,
} from './common';
import {
  CreateGeneralInviteRequestSchema,
  GeneralInviteCreatedSchema,
  GeneralInvitePageSchema,
  GeneralInviteSchema,
  RevokeGeneralInviteRequestSchema,
  RoundReadinessSchema,
} from './pilot';
import {
  AdminElevationTokenSchema,
  AdminPasskeyAuthenticationOptionsSchema,
  AdminPasskeyAuthenticationVerificationSchema,
  AdminPasskeyRegistrationOptionsRequestSchema,
  AdminPasskeyRegistrationOptionsSchema,
  AdminPasskeyRegistrationVerificationSchema,
  AdminPasskeySchema,
} from './passkeys';

export const AdminRoundSchema = z.object({
  id: UuidSchema,
  name: z.string().min(1).max(100),
  status: RoundStatusSchema,
  startsAt: TimestampSchema,
  endedAt: TimestampSchema.nullable(),
  participantCount: NonNegativeIntegerSchema,
  survivorCount: NonNegativeIntegerSchema,
  zombieCount: NonNegativeIntegerSchema,
  eventRevision: NonNegativeIntegerSchema,
  winningSide: WinningSideSchema.nullable().optional(),
  winnerPlayerId: UuidSchema.nullable().optional(),
  finalStandStartedAt: TimestampSchema.nullable().optional(),
  finalStandEndsAt: TimestampSchema.nullable().optional(),
  safetyEndsAt: TimestampSchema.nullable().optional(),
  readiness: RoundReadinessSchema.optional(),
});

export const AdminCreateRoundRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    startsAt: TimestampSchema,
    safetyEndsAt: TimestampSchema,
  })
  .refine((value) => Date.parse(value.safetyEndsAt) > Date.parse(value.startsAt), {
    message: 'safetyEndsAt must be after startsAt',
    path: ['safetyEndsAt'],
  })
  .refine(
    (value) =>
      Date.parse(value.safetyEndsAt) <=
      Date.parse(value.startsAt) + GAME_RULES.maximumRoundDurationMs,
    {
      message: 'safetyEndsAt must be no more than eight hours after startsAt',
      path: ['safetyEndsAt'],
    },
  );

export const AdminRoundMutationReceiptSchema = z.object({
  roundId: UuidSchema,
  status: RoundStatusSchema,
  acceptedAt: TimestampSchema,
  eventRevision: NonNegativeIntegerSchema,
});

export const AdminCancelRoundRequestSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
});

export const AdminRoundPageSchema = z.object({
  rounds: z.array(AdminRoundSchema),
  page: PageInfoSchema,
});

export const AdminPlayerSchema = z.object({
  playerId: UuidSchema,
  displayName: z.string().min(1).max(40),
  accountStatus: AccountStatusSchema,
  joinedAt: TimestampSchema,
  activeRoundCount: NonNegativeIntegerSchema,
  reportCount: NonNegativeIntegerSchema,
});

export const AdminPlayerPageSchema = z.object({
  players: z.array(AdminPlayerSchema),
  page: PageInfoSchema,
});

export const AdminAbuseReportSchema = z.object({
  id: UuidSchema,
  reporterPlayerId: UuidSchema,
  reportedPlayerId: UuidSchema,
  roundId: UuidSchema.nullable(),
  category: z.enum(['harassment', 'unsafe_behavior', 'cheating', 'inappropriate_name', 'other']),
  description: z.string().min(1).max(2000),
  status: z.enum(['open', 'reviewing', 'resolved', 'dismissed']),
  createdAt: TimestampSchema,
  resolvedAt: TimestampSchema.nullable(),
});

export const AdminAbuseReportPageSchema = z.object({
  reports: z.array(AdminAbuseReportSchema),
  page: PageInfoSchema,
});

export const AdminAuditEventSchema = z.object({
  id: UuidSchema,
  occurredAt: TimestampSchema,
  actorType: z.enum(['account', 'admin', 'service']),
  actorId: UuidSchema.nullable(),
  action: z.string().min(1).max(100),
  subjectType: z.string().min(1).max(100),
  subjectId: UuidSchema.nullable(),
  requestId: z.string().min(1).max(128).nullable(),
  outcome: z.enum(['accepted', 'rejected', 'failed']),
});

export const AdminAuditPageSchema = z.object({
  events: z.array(AdminAuditEventSchema),
  page: PageInfoSchema,
});

export const ModerationActionRequestSchema = z.object({
  action: z.enum(['suspend', 'reinstate', 'dismiss_report']),
  reason: z.string().trim().min(1).max(1000),
});

export const ModerationActionReceiptSchema = z.object({
  id: UuidSchema,
  playerId: UuidSchema,
  action: z.enum(['suspend', 'reinstate', 'dismiss_report']),
  createdAt: TimestampSchema,
});

export const AdminCreateSimulationRoundRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  startsAt: TimestampSchema,
  participantPlayerIds: z.array(UuidSchema).min(2).max(10_000),
  randomSeed: z.number().int().nonnegative(),
});

export const AdminAdvanceSimulationRequestSchema = z.object({
  through: TimestampSchema,
});

export const AdminSetSimulationProximityRequestSchema = z.object({
  firstPlayerId: UuidSchema,
  secondPlayerId: UuidSchema,
  relationship: z.enum(['nearby', 'apart']),
});

export const AdminSimulationMutationReceiptSchema = z.object({
  roundId: UuidSchema,
  acceptedAt: TimestampSchema,
  revision: NonNegativeIntegerSchema,
});

export const AdminListQuerySchema = z.object({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.string().min(1).max(50).optional(),
});
export const AdminRoundPathParamsSchema = z.object({ roundId: UuidSchema });
export const AdminPlayerPathParamsSchema = z.object({ playerId: UuidSchema });
export const AdminInvitePathParamsSchema = AdminRoundPathParamsSchema.extend({
  inviteId: UuidSchema,
});

export const ADMIN_ROUTES = {
  createRound: {
    method: 'POST',
    path: '/api/v1/admin/rounds',
    body: AdminCreateRoundRequestSchema,
    response: AdminRoundMutationReceiptSchema,
    authorization: 'admin-elevation',
  },
  cancelRound: {
    method: 'POST',
    path: '/api/v1/admin/rounds/:roundId/cancellation',
    params: AdminRoundPathParamsSchema,
    body: AdminCancelRoundRequestSchema,
    response: AdminRoundMutationReceiptSchema,
    authorization: 'admin-elevation',
  },
  getRoundReadiness: {
    method: 'GET',
    path: '/api/v1/admin/rounds/:roundId/readiness',
    params: AdminRoundPathParamsSchema,
    response: RoundReadinessSchema,
    authorization: 'admin-elevation',
  },
  createGeneralInvite: {
    method: 'POST',
    path: '/api/v1/admin/rounds/:roundId/general-invites',
    params: AdminRoundPathParamsSchema,
    body: CreateGeneralInviteRequestSchema,
    response: GeneralInviteCreatedSchema,
    authorization: 'admin-elevation',
  },
  listGeneralInvites: {
    method: 'GET',
    path: '/api/v1/admin/rounds/:roundId/general-invites',
    params: AdminRoundPathParamsSchema,
    response: GeneralInvitePageSchema,
    authorization: 'admin-elevation',
  },
  revokeGeneralInvite: {
    method: 'POST',
    path: '/api/v1/admin/rounds/:roundId/general-invites/:inviteId/revocation',
    params: AdminInvitePathParamsSchema,
    body: RevokeGeneralInviteRequestSchema,
    response: GeneralInviteSchema,
    authorization: 'admin-elevation',
  },
  beginPasskeyRegistration: {
    method: 'POST',
    path: '/api/v1/admin/passkeys/registration-options',
    body: AdminPasskeyRegistrationOptionsRequestSchema,
    response: AdminPasskeyRegistrationOptionsSchema,
  },
  verifyPasskeyRegistration: {
    method: 'POST',
    path: '/api/v1/admin/passkeys',
    body: AdminPasskeyRegistrationVerificationSchema,
    response: AdminPasskeySchema,
  },
  beginPasskeyAuthentication: {
    method: 'POST',
    path: '/api/v1/admin/elevation-options',
    response: AdminPasskeyAuthenticationOptionsSchema,
  },
  verifyPasskeyAuthentication: {
    method: 'POST',
    path: '/api/v1/admin/elevations',
    body: AdminPasskeyAuthenticationVerificationSchema,
    response: AdminElevationTokenSchema,
  },
  createSimulationRound: {
    method: 'POST',
    path: '/api/v1/admin/simulation/rounds',
    body: AdminCreateSimulationRoundRequestSchema,
    response: AdminSimulationMutationReceiptSchema,
    authorization: 'admin-elevation',
  },
  advanceSimulation: {
    method: 'POST',
    path: '/api/v1/admin/simulation/rounds/:roundId/advance',
    params: AdminRoundPathParamsSchema,
    body: AdminAdvanceSimulationRequestSchema,
    response: AdminSimulationMutationReceiptSchema,
    authorization: 'admin-elevation',
  },
  setSimulationProximity: {
    method: 'PUT',
    path: '/api/v1/admin/simulation/rounds/:roundId/proximity',
    params: AdminRoundPathParamsSchema,
    body: AdminSetSimulationProximityRequestSchema,
    response: AdminSimulationMutationReceiptSchema,
    authorization: 'admin-elevation',
  },
  listRounds: {
    method: 'GET',
    path: '/api/v1/admin/rounds',
    query: AdminListQuerySchema,
    response: AdminRoundPageSchema,
    authorization: 'admin-elevation',
  },
  getRound: {
    method: 'GET',
    path: '/api/v1/admin/rounds/:roundId',
    params: AdminRoundPathParamsSchema,
    response: AdminRoundSchema,
    authorization: 'admin-elevation',
  },
  listPlayers: {
    method: 'GET',
    path: '/api/v1/admin/players',
    query: AdminListQuerySchema,
    response: AdminPlayerPageSchema,
    authorization: 'admin-elevation',
  },
  listReports: {
    method: 'GET',
    path: '/api/v1/admin/abuse-reports',
    query: AdminListQuerySchema,
    response: AdminAbuseReportPageSchema,
    authorization: 'admin-elevation',
  },
  moderatePlayer: {
    method: 'POST',
    path: '/api/v1/admin/players/:playerId/moderation-actions',
    params: AdminPlayerPathParamsSchema,
    body: ModerationActionRequestSchema,
    response: ModerationActionReceiptSchema,
    authorization: 'admin-elevation',
  },
  listAuditEvents: {
    method: 'GET',
    path: '/api/v1/admin/audit-events',
    query: AdminListQuerySchema,
    response: AdminAuditPageSchema,
    authorization: 'admin-elevation',
  },
} as const;
