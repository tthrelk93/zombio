import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import type { Kysely, Transaction } from 'kysely';

import type { Database } from '../schema';

export type IncidentCategory =
  'harassment' | 'unsafe_behavior' | 'cheating' | 'inappropriate_name' | 'other';

export interface StoredProximityCapability {
  readonly evidenceId: string;
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly opaqueTokenHash: Uint8Array;
  readonly source: 'simulated' | 'device_gps';
  readonly observedAt: Date;
  readonly expiresAt: Date;
}

export interface ConsumedProximityCapability {
  readonly evidenceId: string;
  readonly roundId: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly replayed: boolean;
}

export type ProximityCapabilityConsumption =
  ConsumedProximityCapability | { readonly rateLimited: true };

export interface IncidentReportRecord {
  readonly reportId: string;
  readonly receivedAt: Date;
  readonly replayed: boolean;
}

export interface SafetyBlockRecord {
  readonly blockId: string;
  readonly effectiveAt: Date;
  readonly created: boolean;
}

export interface AdminEnforcementRecord {
  readonly enforcementId: string;
  readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
  readonly createdAt: Date;
}

export class ProximitySafetyConflictError extends Error {
  constructor(readonly code: 'IDEMPOTENCY_CONFLICT' | 'RESOURCE_NOT_FOUND' | 'CONFLICT') {
    super(`Proximity safety operation failed: ${code}`);
    this.name = 'ProximitySafetyConflictError';
  }
}

function sameBytes(first: Uint8Array, second: Uint8Array): boolean {
  return first.byteLength === second.byteLength && timingSafeEqual(first, second);
}

function databaseDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

// Generated timestamps in the sealed schema expose a nested ColumnType as the
// write type. PostgreSQL still receives a Date at runtime.
function generatedTimestamp(value: Date): never {
  return value as never;
}

function incidentRequestHash(input: {
  readonly reportedPlayerId: string;
  readonly roundId: string | null;
  readonly category: IncidentCategory;
  readonly description: string;
}): Uint8Array {
  return createHash('sha256')
    .update(
      JSON.stringify([input.reportedPlayerId, input.roundId, input.category, input.description]),
      'utf8',
    )
    .digest();
}

function replayedIncident(body: unknown): IncidentReportRecord | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null;
  }
  const candidate = body as { readonly reportId?: unknown; readonly receivedAt?: unknown };
  if (typeof candidate.reportId !== 'string' || typeof candidate.receivedAt !== 'string') {
    return null;
  }
  const receivedAt = new Date(candidate.receivedAt);
  return Number.isFinite(receivedAt.getTime())
    ? { reportId: candidate.reportId, receivedAt, replayed: true }
    : null;
}

export class ProximitySafetyRepository {
  constructor(private readonly database: Kysely<Database>) {}

  async recordCapability(capability: StoredProximityCapability): Promise<void> {
    await this.database
      .insertInto('proximity_evidence')
      .values({
        id: capability.evidenceId,
        opaque_token_hash: capability.opaqueTokenHash,
        round_id: capability.roundId,
        attacker_participant_id: capability.attackerParticipantId,
        target_participant_id: capability.targetParticipantId,
        source: capability.source,
        verified_within_threshold: true,
        observed_at: capability.observedAt,
        expires_at: capability.expiresAt,
        consumed_at: null,
      })
      .execute();
  }

  async consumeCapability(input: {
    readonly opaqueTokenHash: Uint8Array;
    readonly attackerParticipantId: string;
    readonly idempotencyKey: string;
    readonly consumedAt: Date;
    readonly lastNewAttemptAt: Date | null;
    readonly minimumIntervalMs: number;
  }): Promise<ProximityCapabilityConsumption | null> {
    return this.database.transaction().execute(async (transaction) => {
      const capability = await transaction
        .selectFrom('proximity_evidence')
        .select([
          'id',
          'round_id',
          'attacker_participant_id',
          'target_participant_id',
          'expires_at',
          'consumed_at',
          'verified_within_threshold',
        ])
        .where('opaque_token_hash', '=', input.opaqueTokenHash)
        .where('attacker_participant_id', '=', input.attackerParticipantId)
        .executeTakeFirst();
      if (
        capability === undefined ||
        !capability.verified_within_threshold ||
        capability.expires_at.getTime() < input.consumedAt.getTime()
      ) {
        return null;
      }

      if (capability.consumed_at !== null) {
        const existing = await transaction
          .selectFrom('infection_attempts')
          .select('created_by_idempotency_key')
          .where('proximity_evidence_id', '=', capability.id)
          .executeTakeFirst();
        if (existing?.created_by_idempotency_key !== input.idempotencyKey) {
          return null;
        }
        return {
          evidenceId: capability.id,
          roundId: capability.round_id,
          attackerParticipantId: capability.attacker_participant_id,
          targetParticipantId: capability.target_participant_id,
          replayed: true,
        };
      }

      if (
        input.lastNewAttemptAt !== null &&
        input.consumedAt.getTime() - input.lastNewAttemptAt.getTime() < input.minimumIntervalMs
      ) {
        return { rateLimited: true };
      }

      const updated = await transaction
        .updateTable('proximity_evidence')
        .set({ consumed_at: input.consumedAt })
        .where('id', '=', capability.id)
        .where('consumed_at', 'is', null)
        .executeTakeFirst();
      if (updated.numUpdatedRows !== 1n) {
        return null;
      }
      return {
        evidenceId: capability.id,
        roundId: capability.round_id,
        attackerParticipantId: capability.attacker_participant_id,
        targetParticipantId: capability.target_participant_id,
        replayed: false,
      };
    });
  }

  async createIncidentReport(input: {
    readonly reporterAccountId: string;
    readonly reporterPlayerId: string;
    readonly reportedPlayerId: string;
    readonly roundId: string | null;
    readonly category: IncidentCategory;
    readonly description: string;
    readonly idempotencyKey: string;
    readonly receivedAt: Date;
  }): Promise<IncidentReportRecord> {
    const requestHash = incidentRequestHash(input);
    return this.database.transaction().execute(async (transaction) => {
      const prior = await transaction
        .selectFrom('idempotency_records')
        .select(['request_hash', 'response_body'])
        .where('account_id', '=', input.reporterAccountId)
        .where('scope', '=', 'safety.incident-report')
        .where('idempotency_key', '=', input.idempotencyKey)
        .executeTakeFirst();
      if (prior !== undefined) {
        if (!sameBytes(prior.request_hash, requestHash)) {
          throw new ProximitySafetyConflictError('IDEMPOTENCY_CONFLICT');
        }
        const replay = replayedIncident(prior.response_body);
        if (replay === null) {
          throw new ProximitySafetyConflictError('CONFLICT');
        }
        return replay;
      }

      const reportId = randomUUID();
      await transaction
        .insertInto('abuse_reports')
        .values({
          id: reportId,
          reporter_player_id: input.reporterPlayerId,
          reported_player_id: input.reportedPlayerId,
          round_id: input.roundId,
          category: input.category,
          description: input.description,
          status: 'open',
          resolved_at: null,
        })
        .execute();
      await transaction
        .insertInto('idempotency_records')
        .values({
          account_id: input.reporterAccountId,
          scope: 'safety.incident-report',
          idempotency_key: input.idempotencyKey,
          request_hash: requestHash,
          response_status: 201,
          response_body: { reportId, receivedAt: input.receivedAt.toISOString() },
          expires_at: new Date(input.receivedAt.getTime() + 24 * 60 * 60_000),
        })
        .execute();
      await this.recordAudit(transaction, {
        id: randomUUID(),
        occurredAt: input.receivedAt,
        actorType: 'account',
        actorId: input.reporterPlayerId,
        action: 'safety.incident_reported',
        subjectType: 'player',
        subjectId: input.reportedPlayerId,
        requestId: input.idempotencyKey,
        outcome: 'accepted',
        context: { category: input.category },
      });
      return { reportId, receivedAt: input.receivedAt, replayed: false };
    });
  }

  async createSafetyBlock(input: {
    readonly reporterPlayerId: string;
    readonly blockedPlayerId: string;
    readonly requestId: string;
    readonly effectiveAt: Date;
  }): Promise<SafetyBlockRecord> {
    return this.database.transaction().execute(async (transaction) => {
      const idempotent = await transaction
        .selectFrom('player_pair_blocks')
        .select(['id', 'blocked_player_id', 'created_at'])
        .where('blocker_player_id', '=', input.reporterPlayerId)
        .where('idempotency_key', '=', input.requestId)
        .executeTakeFirst();
      if (idempotent !== undefined) {
        if (idempotent.blocked_player_id !== input.blockedPlayerId) {
          throw new ProximitySafetyConflictError('IDEMPOTENCY_CONFLICT');
        }
        return {
          blockId: idempotent.id,
          effectiveAt: databaseDate(idempotent.created_at),
          created: false,
        };
      }

      const existing = await transaction
        .selectFrom('player_pair_blocks')
        .select(['id', 'created_at'])
        .where('blocker_player_id', '=', input.reporterPlayerId)
        .where('blocked_player_id', '=', input.blockedPlayerId)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (existing !== undefined) {
        return {
          blockId: existing.id,
          effectiveAt: databaseDate(existing.created_at),
          created: false,
        };
      }

      const blockId = randomUUID();
      await transaction
        .insertInto('player_pair_blocks')
        .values({
          id: blockId,
          blocker_player_id: input.reporterPlayerId,
          blocked_player_id: input.blockedPlayerId,
          idempotency_key: input.requestId,
          created_at: generatedTimestamp(input.effectiveAt),
          revoked_at: null,
        })
        .execute();
      await this.recordAudit(transaction, {
        id: randomUUID(),
        occurredAt: input.effectiveAt,
        actorType: 'account',
        actorId: input.reporterPlayerId,
        action: 'safety.block',
        subjectType: 'player',
        subjectId: input.blockedPlayerId,
        requestId: input.requestId,
        outcome: 'accepted',
        context: { coEnrollment: 'excluded', reporterOutcome: 'forfeit' },
      });
      return { blockId, effectiveAt: input.effectiveAt, created: true };
    });
  }

  async hasCoEnrollmentExclusion(firstPlayerId: string, secondPlayerId: string): Promise<boolean> {
    const exclusion = await this.database
      .selectFrom('player_pair_blocks')
      .select('id')
      .where('revoked_at', 'is', null)
      .where((expression) =>
        expression.or([
          expression.and([
            expression('blocker_player_id', '=', firstPlayerId),
            expression('blocked_player_id', '=', secondPlayerId),
          ]),
          expression.and([
            expression('blocker_player_id', '=', secondPlayerId),
            expression('blocked_player_id', '=', firstPlayerId),
          ]),
        ]),
      )
      .executeTakeFirst();
    return exclusion !== undefined;
  }

  async applyAdminEnforcement(input: {
    readonly adminAccountId: string;
    readonly playerId: string;
    readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
    readonly reason: string;
    readonly requestId: string;
    readonly occurredAt: Date;
  }): Promise<AdminEnforcementRecord> {
    return this.database.transaction().execute(async (transaction) => {
      const player = await transaction
        .selectFrom('players')
        .select('account_id')
        .where('id', '=', input.playerId)
        .executeTakeFirst();
      if (player === undefined) {
        throw new ProximitySafetyConflictError('RESOURCE_NOT_FOUND');
      }

      let reportId: string | null = null;
      if (input.action === 'suspend' || input.action === 'reinstate') {
        await transaction
          .updateTable('accounts')
          .set({ status: input.action === 'suspend' ? 'suspended' : 'active' })
          .where('id', '=', player.account_id)
          .execute();
      } else {
        const report = await transaction
          .selectFrom('abuse_reports')
          .select('id')
          .where('reported_player_id', '=', input.playerId)
          .where('status', 'in', ['open', 'reviewing'])
          .orderBy('created_at', 'desc')
          .executeTakeFirst();
        if (report === undefined) {
          throw new ProximitySafetyConflictError('RESOURCE_NOT_FOUND');
        }
        reportId = report.id;
        await transaction
          .updateTable('abuse_reports')
          .set({ status: 'dismissed', resolved_at: input.occurredAt })
          .where('id', '=', report.id)
          .execute();
      }

      const enforcementId = randomUUID();
      await transaction
        .insertInto('moderation_actions')
        .values({
          id: enforcementId,
          report_id: reportId,
          player_id: input.playerId,
          admin_account_id: input.adminAccountId,
          action: input.action,
          reason: input.reason,
        })
        .execute();
      await this.recordAudit(transaction, {
        id: randomUUID(),
        occurredAt: input.occurredAt,
        actorType: 'admin',
        actorId: input.adminAccountId,
        action: `moderation.${input.action}`,
        subjectType: 'player',
        subjectId: input.playerId,
        requestId: input.requestId,
        outcome: 'accepted',
        context: { enforcement: input.action },
      });
      return { enforcementId, action: input.action, createdAt: input.occurredAt };
    });
  }

  private async recordAudit(
    transaction: Transaction<Database>,
    audit: {
      readonly id: string;
      readonly occurredAt: Date;
      readonly actorType: 'account' | 'admin' | 'service';
      readonly actorId: string | null;
      readonly action: string;
      readonly subjectType: string;
      readonly subjectId: string | null;
      readonly requestId: string | null;
      readonly outcome: 'accepted' | 'rejected' | 'failed';
      readonly context: Readonly<Record<string, string>>;
    },
  ): Promise<void> {
    await transaction
      .insertInto('security_audits')
      .values({
        id: audit.id,
        actor_type: audit.actorType,
        actor_id: audit.actorId,
        action: audit.action,
        subject_type: audit.subjectType,
        subject_id: audit.subjectId,
        request_id: audit.requestId,
        outcome: audit.outcome,
        redacted_context: audit.context,
      })
      .execute();
  }
}
