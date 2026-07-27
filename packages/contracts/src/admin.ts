import { z } from 'zod';

import {
  AccountStatusSchema,
  NonNegativeIntegerSchema,
  PageInfoSchema,
  RoundStatusSchema,
  TimestampSchema,
  UuidSchema,
} from './common';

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

export const ADMIN_ROUTES = {
  createSimulationRound: {
    method: 'POST',
    path: '/api/v1/admin/simulation/rounds',
    body: AdminCreateSimulationRoundRequestSchema,
    response: AdminSimulationMutationReceiptSchema,
  },
  advanceSimulation: {
    method: 'POST',
    path: '/api/v1/admin/simulation/rounds/:roundId/advance',
    params: AdminRoundPathParamsSchema,
    body: AdminAdvanceSimulationRequestSchema,
    response: AdminSimulationMutationReceiptSchema,
  },
  setSimulationProximity: {
    method: 'PUT',
    path: '/api/v1/admin/simulation/rounds/:roundId/proximity',
    params: AdminRoundPathParamsSchema,
    body: AdminSetSimulationProximityRequestSchema,
    response: AdminSimulationMutationReceiptSchema,
  },
  listRounds: {
    method: 'GET',
    path: '/api/v1/admin/rounds',
    query: AdminListQuerySchema,
    response: AdminRoundPageSchema,
  },
  getRound: {
    method: 'GET',
    path: '/api/v1/admin/rounds/:roundId',
    params: AdminRoundPathParamsSchema,
    response: AdminRoundSchema,
  },
  listPlayers: {
    method: 'GET',
    path: '/api/v1/admin/players',
    query: AdminListQuerySchema,
    response: AdminPlayerPageSchema,
  },
  listReports: {
    method: 'GET',
    path: '/api/v1/admin/abuse-reports',
    query: AdminListQuerySchema,
    response: AdminAbuseReportPageSchema,
  },
  moderatePlayer: {
    method: 'POST',
    path: '/api/v1/admin/players/:playerId/moderation-actions',
    params: AdminPlayerPathParamsSchema,
    body: ModerationActionRequestSchema,
    response: ModerationActionReceiptSchema,
  },
  listAuditEvents: {
    method: 'GET',
    path: '/api/v1/admin/audit-events',
    query: AdminListQuerySchema,
    response: AdminAuditPageSchema,
  },
} as const;
