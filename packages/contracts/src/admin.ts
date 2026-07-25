import { z } from 'zod';
import {
  AccountIdSchema,
  AccountStatusSchema,
  ReportIdSchema,
  RoundIdSchema,
  RoundStatusSchema,
  TimestampSchema,
} from './models.js';

export const ADMIN_ROUTES_V1 = Object.freeze({
  listRounds: { method: 'GET', path: '/api/v1/admin/rounds' },
  getRound: { method: 'GET', path: '/api/v1/admin/rounds/:roundId' },
  cancelRound: { method: 'POST', path: '/api/v1/admin/rounds/:roundId/cancel' },
  listAccounts: { method: 'GET', path: '/api/v1/admin/accounts' },
  getAccount: { method: 'GET', path: '/api/v1/admin/accounts/:accountId' },
  suspendAccount: {
    method: 'POST',
    path: '/api/v1/admin/accounts/:accountId/suspend',
  },
  restoreAccount: {
    method: 'POST',
    path: '/api/v1/admin/accounts/:accountId/restore',
  },
  listReports: { method: 'GET', path: '/api/v1/admin/reports' },
  getReport: { method: 'GET', path: '/api/v1/admin/reports/:reportId' },
  resolveReport: {
    method: 'POST',
    path: '/api/v1/admin/reports/:reportId/resolve',
  },
  listAuditEvents: { method: 'GET', path: '/api/v1/admin/audit-events' },
});

// Admin contracts expose aggregate gameplay state, never precise or derived
// player positions.
export const AdminRoundSummarySchema = z
  .object({
    roundId: RoundIdSchema,
    name: z.string(),
    status: RoundStatusSchema,
    participants: z.number().int().nonnegative(),
    survivors: z.number().int().nonnegative(),
    zombies: z.number().int().nonnegative(),
    pendingInfections: z.number().int().nonnegative(),
    startsAt: TimestampSchema.nullable(),
    endedAt: TimestampSchema.nullable(),
  })
  .strict();

export const AdminAccountSummarySchema = z
  .object({
    accountId: AccountIdSchema,
    handle: z.string(),
    status: AccountStatusSchema,
    createdAt: TimestampSchema,
    openReportCount: z.number().int().nonnegative(),
  })
  .strict();

export const AdminReportSchema = z
  .object({
    reportId: ReportIdSchema,
    reporterAccountId: AccountIdSchema,
    reportedAccountId: AccountIdSchema.nullable(),
    roundId: RoundIdSchema.nullable(),
    category: z.string(),
    description: z.string(),
    status: z.enum(['open', 'investigating', 'resolved', 'dismissed']),
    createdAt: TimestampSchema,
  })
  .strict();

export const AdminAuditEntrySchema = z
  .object({
    id: z.string().uuid(),
    actorAccountId: AccountIdSchema.nullable(),
    action: z.string().min(1).max(100),
    targetType: z.string().min(1).max(50),
    targetId: z.string().uuid().nullable(),
    occurredAt: TimestampSchema,
    requestId: z.string().min(1).max(100),
  })
  .strict();

export const AdminListQuerySchema = z
  .object({
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    status: z.string().max(30).optional(),
  })
  .strict();

export const AdminModerationActionRequestSchema = z
  .object({
    reason: z.string().min(1).max(500),
  })
  .strict();

export const AdminResolveReportRequestSchema = z
  .object({
    resolution: z.enum(['resolved', 'dismissed']),
    reason: z.string().min(1).max(500),
    accountAction: z.enum(['none', 'warn', 'suspend']).default('none'),
  })
  .strict();
