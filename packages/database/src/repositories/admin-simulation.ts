import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type pg from 'pg';
import { z } from 'zod';

const INVITE_SCOPE_PREFIX = 'admin.round-invite:';
const SIMULATION_SCOPE = 'admin.simulation-state';
const coordinatePair = /(?:[-+]?\d{1,2}(?:\.\d{3,})\s*[,/]\s*[-+]?\d{1,3}(?:\.\d{3,}))/gu;
const labeledCoordinate = /\b(?:lat(?:itude)?|lon(?:gitude)?)[\s:=]+[-+]?\d{1,3}(?:\.\d+)?\b/giu;

const TimestampSchema = z.string().datetime({ offset: true });
const InviteSchema = z.object({
  id: z.string().uuid(),
  roundId: z.string().uuid(),
  label: z.string().min(1).max(100),
  code: z.string().min(1).max(256),
  uses: z.number().int().nonnegative(),
  maxUses: z.number().int().positive().nullable(),
  expiresAt: TimestampSchema,
  revokedAt: TimestampSchema.nullable(),
});
const InternalParticipantSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string().min(1).max(40),
  state: z.enum([
    'survivor',
    'infection_pending',
    'zombie_incubating',
    'zombie_active',
    'forfeited',
  ]),
  zone: z.string().min(1).max(100),
  lastMovedAt: TimestampSchema.nullable(),
  simulated: z.literal(true),
  northMeters: z.number().int(),
  eastMeters: z.number().int(),
});
const InternalSimulationStateSchema = z.object({
  kind: z.literal('admin-simulation-state-v1'),
  roundId: z.string().uuid(),
  now: TimestampSchema,
  seed: z.number().int().nonnegative(),
  participants: z.array(InternalParticipantSchema),
});

type RoundStatus = 'scheduled' | 'active' | 'completed' | 'canceled';
type IncidentCategory =
  'harassment' | 'unsafe_behavior' | 'cheating' | 'inappropriate_name' | 'other';
type SimulationEnvironment = 'development' | 'production';
type InternalSimulationState = z.infer<typeof InternalSimulationStateSchema>;
type InternalSimulatedParticipant = z.infer<typeof InternalParticipantSchema>;
type RoundInviteView = z.infer<typeof InviteSchema>;

export interface AdminRuntimeForfeiter {
  forfeitParticipant(input: {
    readonly commandId: string;
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: 'safety';
    readonly roundId: string;
  }): Promise<{
    readonly kind: 'applied' | 'duplicate' | 'rejected';
    readonly rejectionReason: string | null;
  }>;
}

interface IdentityRow extends pg.QueryResultRow {
  readonly account_id: string;
  readonly email: string;
  readonly display_name: string;
  readonly player_id: string;
}

interface RoundRow extends pg.QueryResultRow {
  readonly id: string;
  readonly name: string;
  readonly status: RoundStatus;
  readonly starts_at: Date;
  readonly ended_at: Date | null;
  readonly participant_count: number;
  readonly survivor_count: number;
  readonly zombie_count: number;
  readonly event_revision: string | number;
}

interface JsonRow extends pg.QueryResultRow {
  readonly account_id: string;
  readonly response_body: unknown;
}

interface IncidentRow extends pg.QueryResultRow {
  readonly id: string;
  readonly reporter_player_id: string;
  readonly reporter_label: string;
  readonly reported_player_id: string;
  readonly reported_label: string;
  readonly round_id: string | null;
  readonly category: string;
  readonly description: string;
  readonly status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  readonly created_at: Date;
  readonly resolved_at: Date | null;
}

interface EventRow extends pg.QueryResultRow {
  readonly id: string;
  readonly occurred_at: Date;
  readonly revision: string | number;
  readonly event_type: string;
  readonly actor_label: string | null;
  readonly subject_label: string | null;
}

interface AuditRow extends pg.QueryResultRow {
  readonly id: string;
  readonly occurred_at: Date;
  readonly actor_type: string;
  readonly action: string;
  readonly subject_type: string;
  readonly outcome: 'accepted' | 'rejected' | 'failed';
}

interface ExistingAuditRow extends pg.QueryResultRow {
  readonly occurred_at: Date;
}

function redactSensitiveText(value: string): string {
  return value
    .replace(coordinatePair, '[location redacted]')
    .replace(labeledCoordinate, '[location redacted]');
}

function hash(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function safeNumber(value: string | number): number {
  const result = Number(value);
  return Number.isSafeInteger(result) && result >= 0 ? result : 0;
}

function parseInvite(value: unknown): RoundInviteView | null {
  const result = InviteSchema.safeParse(value);
  return result.success ? result.data : null;
}

function parseSimulation(value: unknown): InternalSimulationState | null {
  const result = InternalSimulationStateSchema.safeParse(value);
  return result.success ? result.data : null;
}

function publicParticipant(participant: InternalSimulatedParticipant) {
  return {
    id: participant.id,
    displayName: participant.displayName,
    state: participant.state,
    zone: participant.zone,
    lastMovedAt: participant.lastMovedAt,
    simulated: true as const,
  };
}

function publicSimulation(state: InternalSimulationState) {
  return {
    roundId: state.roundId,
    now: state.now,
    seed: state.seed,
    participants: state.participants.map(publicParticipant),
  };
}

function deterministicUuid(roundId: string, seed: number, ordinal: number): string {
  const digest = createHash('sha256').update(`${roundId}:${seed}:${ordinal}`, 'utf8').digest('hex');
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

async function transaction<T>(
  pool: pg.Pool,
  operation: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class PostgresAdminSimulationRepository {
  readonly environment: SimulationEnvironment;

  constructor(
    private readonly pool: pg.Pool,
    private readonly runtime: AdminRuntimeForfeiter,
    environment: SimulationEnvironment,
  ) {
    this.environment = environment;
  }

  async findAdministratorIdentity(accountId: string) {
    const result = await this.pool.query<IdentityRow>(
      `SELECT account.id AS account_id, account.email, player.id AS player_id,
              player.display_name
       FROM accounts AS account
       INNER JOIN players AS player ON player.account_id = account.id
       WHERE account.id = $1 AND account.status = 'active'`,
      [accountId],
    );
    const identity = result.rows[0];
    return identity === undefined
      ? null
      : {
          id: identity.account_id,
          email: identity.email,
          displayName: identity.display_name,
          role: 'administrator' as const,
        };
  }

  async listAdminRounds(limit: number) {
    const [rounds, simulations] = await Promise.all([
      this.pool.query<RoundRow>(
        `SELECT round.id, round.name, round.status, round.starts_at, round.ended_at,
                round.event_revision,
                COUNT(participant.id)::integer AS participant_count,
                COUNT(participant.id) FILTER (
                  WHERE participant.state IN ('survivor', 'infection_pending')
                )::integer AS survivor_count,
                COUNT(participant.id) FILTER (
                  WHERE participant.state IN ('zombie_incubating', 'zombie_active')
                )::integer AS zombie_count
         FROM rounds AS round
         LEFT JOIN round_participants AS participant ON participant.round_id = round.id
         GROUP BY round.id
         ORDER BY round.starts_at DESC, round.id
         LIMIT $1`,
        [limit],
      ),
      this.pool.query<JsonRow>(
        `SELECT account_id, response_body
         FROM idempotency_records
         WHERE scope = $1`,
        [SIMULATION_SCOPE],
      ),
    ]);
    const simulatedCounts = new Map<string, number>();
    for (const row of simulations.rows) {
      const state = parseSimulation(row.response_body);
      if (state !== null) simulatedCounts.set(state.roundId, state.participants.length);
    }
    return rounds.rows.map((round) => ({
      id: round.id,
      name: round.name,
      status: round.status,
      startsAt: round.starts_at.toISOString(),
      endedAt: round.ended_at?.toISOString() ?? null,
      participantCount: round.participant_count,
      survivorCount: round.survivor_count,
      zombieCount: round.zombie_count,
      simulatedParticipantCount: simulatedCounts.get(round.id) ?? 0,
      eventRevision: safeNumber(round.event_revision),
    }));
  }

  async listInvites(roundId: string) {
    const result = await this.pool.query<JsonRow>(
      `SELECT account_id, response_body
       FROM idempotency_records
       WHERE scope = $1
       ORDER BY created_at DESC`,
      [`${INVITE_SCOPE_PREFIX}${roundId}`],
    );
    return result.rows
      .map((row) => parseInvite(row.response_body))
      .filter((invite): invite is RoundInviteView => invite !== null);
  }

  async createInvite(input: {
    readonly administratorAccountId: string;
    readonly expiresAt: Date;
    readonly label: string;
    readonly maxUses: number | null;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }) {
    return transaction(this.pool, async (client) => {
      const round = await client.query('SELECT id FROM rounds WHERE id = $1 FOR UPDATE', [
        input.roundId,
      ]);
      if (round.rowCount === 0) return null;
      const invite = {
        id: randomUUID(),
        roundId: input.roundId,
        label: input.label,
        code: randomBytes(18).toString('base64url'),
        uses: 0,
        maxUses: input.maxUses,
        expiresAt: input.expiresAt.toISOString(),
        revokedAt: null,
      } satisfies RoundInviteView;
      await client.query(
        `INSERT INTO idempotency_records
          (account_id, scope, idempotency_key, request_hash, response_status,
           response_body, created_at, expires_at)
         VALUES ($1, $2, $3, $4, 201, $5::jsonb, $6, $7)`,
        [
          input.administratorAccountId,
          `${INVITE_SCOPE_PREFIX}${input.roundId}`,
          invite.id,
          hash(JSON.stringify(invite)),
          JSON.stringify(invite),
          input.now,
          input.expiresAt,
        ],
      );
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: 'admin.invite_created',
        context: { request: input.requestId },
        now: input.now,
        requestId: input.requestId,
        subjectId: invite.id,
        subjectType: 'round_invite',
      });
      return invite;
    });
  }

  async revokeInvite(input: {
    readonly administratorAccountId: string;
    readonly inviteId: string;
    readonly now: Date;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }) {
    return transaction(this.pool, async (client) => {
      const stored = await client.query<JsonRow>(
        `SELECT account_id, response_body
         FROM idempotency_records
         WHERE scope = $1 AND idempotency_key = $2
         ORDER BY created_at
         LIMIT 1
         FOR UPDATE`,
        [`${INVITE_SCOPE_PREFIX}${input.roundId}`, input.inviteId],
      );
      const row = stored.rows[0];
      const invite = row === undefined ? null : parseInvite(row.response_body);
      if (row === undefined || invite === null) return null;
      if (invite.revokedAt !== null) return invite;
      const revoked = { ...invite, revokedAt: input.now.toISOString() } satisfies RoundInviteView;
      await client.query(
        `UPDATE idempotency_records
         SET response_body = $1::jsonb
         WHERE account_id = $2 AND scope = $3 AND idempotency_key = $4`,
        [
          JSON.stringify(revoked),
          row.account_id,
          `${INVITE_SCOPE_PREFIX}${input.roundId}`,
          input.inviteId,
        ],
      );
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: 'admin.invite_revoked',
        context: { reason: redactSensitiveText(input.reason) },
        now: input.now,
        requestId: input.requestId,
        subjectId: invite.id,
        subjectType: 'round_invite',
      });
      return revoked;
    });
  }

  async listIncidents(limit: number) {
    const result = await this.pool.query<IncidentRow>(
      `SELECT report.id, report.reporter_player_id, reporter.display_name AS reporter_label,
              report.reported_player_id, reported.display_name AS reported_label,
              report.round_id, report.category, report.description, report.status,
              report.created_at, report.resolved_at
       FROM abuse_reports AS report
       INNER JOIN players AS reporter ON reporter.id = report.reporter_player_id
       INNER JOIN players AS reported ON reported.id = report.reported_player_id
       ORDER BY report.created_at DESC, report.id
       LIMIT $1`,
      [limit],
    );
    return result.rows.map((report) => ({
      id: report.id,
      reporterPlayerId: report.reporter_player_id,
      reporterLabel: report.reporter_label,
      reportedPlayerId: report.reported_player_id,
      reportedLabel: report.reported_label,
      roundId: report.round_id,
      category: this.incidentCategory(report.category),
      description: redactSensitiveText(report.description),
      status: report.status,
      createdAt: report.created_at.toISOString(),
      resolvedAt: report.resolved_at?.toISOString() ?? null,
    }));
  }

  async applyModeration(input: {
    readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: string;
    readonly reportId: string | null;
    readonly requestId: string;
  }) {
    return transaction(this.pool, async (client) => {
      const player = await client.query<{ account_id: string } & pg.QueryResultRow>(
        'SELECT account_id FROM players WHERE id = $1 FOR UPDATE',
        [input.playerId],
      );
      const accountId = player.rows[0]?.account_id;
      if (accountId === undefined) return null;
      let reportId: string | null = null;
      if (input.action === 'dismiss_report') {
        if (input.reportId === null) return null;
        const report = await client.query(
          `UPDATE abuse_reports
           SET status = 'dismissed', resolved_at = $1, updated_at = $1
           WHERE id = $2 AND reported_player_id = $3 AND status IN ('open', 'reviewing')
           RETURNING id`,
          [input.now, input.reportId, input.playerId],
        );
        if (report.rowCount === 0) return null;
        reportId = input.reportId;
      } else {
        await client.query('UPDATE accounts SET status = $1, updated_at = $2 WHERE id = $3', [
          input.action === 'suspend' ? 'suspended' : 'active',
          input.now,
          accountId,
        ]);
      }
      const id = randomUUID();
      const reason = redactSensitiveText(input.reason);
      await client.query(
        `INSERT INTO moderation_actions
          (id, report_id, player_id, admin_account_id, action, reason, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          reportId,
          input.playerId,
          input.administratorAccountId,
          input.action,
          reason,
          input.now,
        ],
      );
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: `moderation.${input.action}`,
        context: { reason },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.playerId,
        subjectType: 'player',
      });
      return {
        id,
        playerId: input.playerId,
        action: input.action,
        createdAt: input.now.toISOString(),
      };
    });
  }

  async forfeitPlayer(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }) {
    const mutation = await this.runtime.forfeitParticipant({
      commandId: `admin:forfeit:${input.requestId}`,
      idempotencyKey: `admin:forfeit:${input.requestId}`,
      now: input.now,
      playerId: input.playerId,
      reason: 'safety',
      roundId: input.roundId,
    });
    if (mutation.kind === 'rejected') {
      return mutation.rejectionReason === 'not_found' ||
        mutation.rejectionReason === 'participant_not_found'
        ? ({ kind: 'not-found' } as const)
        : ({ kind: 'conflict' } as const);
    }
    const createdAt = await transaction(this.pool, async (client) => {
      const existing = await client.query<ExistingAuditRow>(
        `SELECT occurred_at FROM security_audits
         WHERE action = 'moderation.forfeit' AND request_id = $1
         LIMIT 1`,
        [input.requestId],
      );
      const prior = existing.rows[0];
      if (prior !== undefined) return prior.occurred_at;
      const reason = redactSensitiveText(input.reason);
      await client.query(
        `INSERT INTO moderation_actions
          (id, report_id, player_id, admin_account_id, action, reason, created_at)
         VALUES ($1, NULL, $2, $3, 'forfeit', $4, $5)`,
        [randomUUID(), input.playerId, input.administratorAccountId, reason, input.now],
      );
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: 'moderation.forfeit',
        context: { reason, roundId: input.roundId },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.playerId,
        subjectType: 'player',
      });
      return input.now;
    });
    return {
      kind: mutation.kind,
      value: { createdAt: createdAt.toISOString() },
    } as const;
  }

  async listRedactedEvents(roundId: string, limit: number) {
    const result = await this.pool.query<EventRow>(
      `SELECT event.id, event.occurred_at, event.revision, event.event_type,
              actor.display_name AS actor_label, subject.display_name AS subject_label
       FROM round_events AS event
       LEFT JOIN round_participants AS actor_participant
         ON actor_participant.id = event.actor_participant_id
       LEFT JOIN players AS actor ON actor.id = actor_participant.player_id
       LEFT JOIN round_participants AS subject_participant
         ON subject_participant.id = event.subject_participant_id
       LEFT JOIN players AS subject ON subject.id = subject_participant.player_id
       WHERE event.round_id = $1
       ORDER BY event.revision DESC
       LIMIT $2`,
      [roundId, limit],
    );
    return result.rows.map((event) => ({
      id: event.id,
      occurredAt: event.occurred_at.toISOString(),
      revision: safeNumber(event.revision),
      category: event.event_type,
      summary: `${event.event_type.replaceAll('.', ' ')} event`,
      actorLabel: event.actor_label,
      subjectLabel: event.subject_label,
      locationDetail: 'redacted' as const,
    }));
  }

  async listAuditEvents(limit: number) {
    const result = await this.pool.query<AuditRow>(
      `SELECT id, occurred_at, actor_type, action, subject_type, outcome
       FROM security_audits
       ORDER BY occurred_at DESC, id
       LIMIT $1`,
      [limit],
    );
    return result.rows.map((audit) => ({
      id: audit.id,
      occurredAt: audit.occurred_at.toISOString(),
      actorType: this.actorType(audit.actor_type),
      action: audit.action,
      subjectType: audit.subject_type,
      outcome: audit.outcome,
    }));
  }

  async getSimulationState(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly roundId: string;
  }) {
    if (this.environment !== 'development') return null;
    return transaction(this.pool, async (client) => {
      const stored = await this.loadSimulation(client, input);
      return stored === null ? null : publicSimulation(stored.state);
    });
  }

  async setSimulationSeed(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
    readonly seed: number;
  }) {
    if (this.environment !== 'development') return null;
    return transaction(this.pool, async (client) => {
      const stored = await this.loadSimulation(client, input);
      if (stored === null) return null;
      const state = { ...stored.state, seed: input.seed };
      await this.writeSimulation(client, stored.ownerAccountId, state);
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: 'simulation.seed_set',
        context: { seed: String(input.seed) },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.roundId,
        subjectType: 'round',
      });
      return publicSimulation(state);
    });
  }

  async advanceSimulationClock(input: {
    readonly administratorAccountId: string;
    readonly milliseconds: number;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }) {
    if (this.environment !== 'development') return null;
    return transaction(this.pool, async (client) => {
      const stored = await this.loadSimulation(client, input);
      if (stored === null) return null;
      const currentTime = new Date(stored.state.now).getTime();
      const state = {
        ...stored.state,
        now: new Date(currentTime + input.milliseconds).toISOString(),
      };
      await this.writeSimulation(client, stored.ownerAccountId, state);
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: 'simulation.clock_advanced',
        context: { milliseconds: String(input.milliseconds) },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.roundId,
        subjectType: 'round',
      });
      return publicSimulation(state);
    });
  }

  async addSimulatedParticipant(input: {
    readonly administratorAccountId: string;
    readonly displayName: string;
    readonly initialState: 'survivor' | 'zombie_active';
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
    readonly zone: string;
  }) {
    if (this.environment !== 'development') return null;
    return transaction(this.pool, async (client) => {
      const stored = await this.loadSimulation(client, input);
      if (stored === null) return null;
      const participant: InternalSimulatedParticipant = {
        id: deterministicUuid(input.roundId, stored.state.seed, stored.state.participants.length),
        displayName: input.displayName,
        state: input.initialState,
        zone: input.zone,
        lastMovedAt: null,
        simulated: true,
        northMeters: 0,
        eastMeters: 0,
      };
      const state = {
        ...stored.state,
        participants: [...stored.state.participants, participant],
      };
      await this.writeSimulation(client, stored.ownerAccountId, state);
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: 'simulation.participant_added',
        context: { initialState: input.initialState, zone: input.zone },
        now: input.now,
        requestId: input.requestId,
        subjectId: participant.id,
        subjectType: 'simulated_participant',
      });
      return publicParticipant(participant);
    });
  }

  async moveSimulatedParticipant(input: {
    readonly administratorAccountId: string;
    readonly direction: 'north' | 'south' | 'east' | 'west' | 'stay';
    readonly now: Date;
    readonly participantId: string;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
    readonly stepMeters: number;
  }) {
    if (this.environment !== 'development') return null;
    return transaction(this.pool, async (client) => {
      const stored = await this.loadSimulation(client, input);
      if (stored === null) return null;
      const index = stored.state.participants.findIndex(({ id }) => id === input.participantId);
      const current = stored.state.participants[index];
      if (current === undefined) return null;
      const moved: InternalSimulatedParticipant = {
        ...current,
        northMeters:
          current.northMeters +
          (input.direction === 'north'
            ? input.stepMeters
            : input.direction === 'south'
              ? -input.stepMeters
              : 0),
        eastMeters:
          current.eastMeters +
          (input.direction === 'east'
            ? input.stepMeters
            : input.direction === 'west'
              ? -input.stepMeters
              : 0),
        lastMovedAt: stored.state.now,
      };
      const participants = [...stored.state.participants];
      participants[index] = moved;
      await this.writeSimulation(client, stored.ownerAccountId, {
        ...stored.state,
        participants,
      });
      await this.recordAudit(client, {
        administratorAccountId: input.administratorAccountId,
        action: 'simulation.participant_moved',
        context: {
          direction: input.direction,
          reason: redactSensitiveText(input.reason),
          stepMeters: String(input.stepMeters),
        },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.participantId,
        subjectType: 'simulated_participant',
      });
      return publicParticipant(moved);
    });
  }

  private async loadSimulation(
    client: pg.PoolClient,
    input: {
      readonly administratorAccountId: string;
      readonly now: Date;
      readonly roundId: string;
    },
  ): Promise<{ readonly ownerAccountId: string; readonly state: InternalSimulationState } | null> {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [input.roundId]);
    const round = await client.query('SELECT id FROM rounds WHERE id = $1', [input.roundId]);
    if (round.rowCount === 0) return null;
    const existing = await client.query<JsonRow>(
      `SELECT account_id, response_body
       FROM idempotency_records
       WHERE scope = $1 AND idempotency_key = $2
       ORDER BY created_at
       LIMIT 1
       FOR UPDATE`,
      [SIMULATION_SCOPE, input.roundId],
    );
    const row = existing.rows[0];
    const parsed = row === undefined ? null : parseSimulation(row.response_body);
    if (row !== undefined && parsed !== null) {
      return { ownerAccountId: row.account_id, state: parsed };
    }
    const state: InternalSimulationState = {
      kind: 'admin-simulation-state-v1',
      roundId: input.roundId,
      now: input.now.toISOString(),
      seed: 0,
      participants: [],
    };
    await client.query(
      `INSERT INTO idempotency_records
        (account_id, scope, idempotency_key, request_hash, response_status,
         response_body, created_at, expires_at)
       VALUES ($1, $2, $3, $4, 200, $5::jsonb, $6, $7)`,
      [
        input.administratorAccountId,
        SIMULATION_SCOPE,
        input.roundId,
        hash(input.roundId),
        JSON.stringify(state),
        input.now,
        new Date(input.now.getTime() + 10 * 365 * 24 * 60 * 60_000),
      ],
    );
    return { ownerAccountId: input.administratorAccountId, state };
  }

  private async writeSimulation(
    client: pg.PoolClient,
    ownerAccountId: string,
    state: InternalSimulationState,
  ): Promise<void> {
    await client.query(
      `UPDATE idempotency_records
       SET response_body = $1::jsonb
       WHERE account_id = $2 AND scope = $3 AND idempotency_key = $4`,
      [JSON.stringify(state), ownerAccountId, SIMULATION_SCOPE, state.roundId],
    );
  }

  private async recordAudit(
    client: pg.PoolClient,
    input: {
      readonly administratorAccountId: string;
      readonly action: string;
      readonly context: Readonly<Record<string, string>>;
      readonly now: Date;
      readonly requestId: string;
      readonly subjectId: string;
      readonly subjectType: string;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO security_audits
        (id, occurred_at, actor_type, actor_id, action, subject_type, subject_id,
         request_id, outcome, redacted_context)
       VALUES ($1, $2, 'admin', $3, $4, $5, $6, $7, 'accepted', $8::jsonb)`,
      [
        randomUUID(),
        input.now,
        input.administratorAccountId,
        input.action,
        input.subjectType,
        input.subjectId,
        input.requestId,
        JSON.stringify(input.context),
      ],
    );
  }

  private incidentCategory(value: string): IncidentCategory {
    switch (value) {
      case 'harassment':
      case 'unsafe_behavior':
      case 'cheating':
      case 'inappropriate_name':
      case 'other':
        return value;
      default:
        return 'other';
    }
  }

  private actorType(value: string): 'account' | 'admin' | 'service' {
    return value === 'account' || value === 'admin' ? value : 'service';
  }
}

export function createPostgresAdminSimulationRepository(
  pool: pg.Pool,
  runtime: AdminRuntimeForfeiter,
  environment: SimulationEnvironment,
): PostgresAdminSimulationRepository {
  return new PostgresAdminSimulationRepository(pool, runtime, environment);
}
