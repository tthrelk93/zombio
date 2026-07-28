import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { RoundStatus, WinningSide } from '@zombio/contracts';
import { sql, type Kysely, type Transaction } from 'kysely';
import type pg from 'pg';

import { createDatabase } from '../database';
import type { Database } from '../schema';

type Executor = Kysely<Database> | Transaction<Database>;

export interface AdminRoundRecord {
  readonly endedAt: string | null;
  readonly eventRevision: number;
  readonly finalStandEndsAt: string | null;
  readonly finalStandStartedAt: string | null;
  readonly id: string;
  readonly name: string;
  readonly participantCount: number;
  readonly readiness?: RoundReadiness;
  readonly safetyEndsAt: string | null;
  readonly startsAt: string;
  readonly status: RoundStatus;
  readonly survivorCount: number;
  readonly winnerPlayerId: string | null;
  readonly winningSide: WinningSide | null;
  readonly zombieCount: number;
}

export interface RoundMutationReceipt {
  readonly acceptedAt: string;
  readonly eventRevision: number;
  readonly roundId: string;
  readonly status: RoundStatus;
}

export interface RoundCancellationReceipt extends RoundMutationReceipt {
  readonly playerIds: readonly string[];
  readonly status: 'canceled';
}

export interface RoundReadiness {
  readonly eligible: number;
  readonly forfeited: number;
  readonly joined: number;
  readonly pushReady: number;
  readonly total: number;
}

export interface GeneralInviteRecord {
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly id: string;
  readonly maximumUses: number;
  readonly revokedAt: string | null;
  readonly roundId: string;
  readonly useCount: number;
}

export interface GeneralInviteCreated extends GeneralInviteRecord {
  readonly code: string;
}

export type CreateGeneralInviteResult =
  | { readonly kind: 'created'; readonly invite: GeneralInviteCreated }
  | { readonly kind: 'already-created' | 'not-found' | 'not-scheduled' };

export interface AdminPlayerRecord {
  readonly accountStatus: 'active' | 'deleted' | 'deletion_pending' | 'suspended';
  readonly activeRoundCount: number;
  readonly displayName: string;
  readonly joinedAt: string;
  readonly playerId: string;
  readonly reportCount: number;
}

export interface RoundOperationsRepositoryOptions {
  readonly privacyVersion: string;
  readonly termsVersion: string;
}

const coordinatePair = /(?:[-+]?\d{1,2}(?:\.\d{3,})\s*[,/]\s*[-+]?\d{1,3}(?:\.\d{3,}))/gu;
const labeledCoordinate = /\b(?:lat(?:itude)?|lon(?:gitude)?)[\s:=]+[-+]?\d{1,3}(?:\.\d+)?\b/giu;

export class PostgresRoundOperationsRepository {
  constructor(
    private readonly database: Kysely<Database>,
    private readonly options: RoundOperationsRepositoryOptions,
  ) {}

  async createRound(input: {
    readonly administratorAccountId: string;
    readonly name: string;
    readonly now: Date;
    readonly requestId: string;
    readonly safetyEndsAt: Date;
    readonly startsAt: Date;
  }): Promise<RoundMutationReceipt> {
    return this.database.transaction().execute(async (transaction) => {
      const roundId = randomUUID();
      const round = await transaction
        .insertInto('rounds')
        .values({
          ended_at: null,
          event_revision: 1,
          final_stand_ends_at: null,
          final_stand_started_at: null,
          final_stand_survivor_player_id: null,
          id: roundId,
          name: input.name,
          safety_ends_at: input.safetyEndsAt,
          starts_at: input.startsAt,
          status: 'scheduled',
          winner_player_id: null,
          winning_side: null,
        })
        .returning(['event_revision', 'id', 'status'])
        .executeTakeFirstOrThrow();
      await transaction
        .insertInto('round_events')
        .values({
          actor_participant_id: null,
          event_type: 'round.created',
          infection_attempt_id: null,
          occurred_at: input.now,
          payload: { safetyEndsAt: input.safetyEndsAt.toISOString() },
          request_id: input.requestId,
          revision: Number(round.event_revision),
          round_id: round.id,
          subject_participant_id: null,
        })
        .execute();
      await insertAudit(transaction, {
        action: 'admin.round_created',
        actorId: input.administratorAccountId,
        context: {},
        now: input.now,
        requestId: input.requestId,
        subjectId: round.id,
        subjectType: 'round',
      });
      return {
        acceptedAt: input.now.toISOString(),
        eventRevision: Number(round.event_revision),
        roundId: round.id,
        status: round.status,
      };
    });
  }

  async cancelRound(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<RoundCancellationReceipt | null> {
    return this.database.transaction().execute(async (transaction) => {
      const round = await transaction
        .selectFrom('rounds')
        .select(['event_revision', 'id', 'starts_at', 'status'])
        .where('id', '=', input.roundId)
        .forUpdate()
        .executeTakeFirst();
      if (round === undefined) return null;
      const participants = await transaction
        .selectFrom('round_participants')
        .select(['player_id'])
        .where('round_id', '=', input.roundId)
        .execute();
      if (round.status === 'canceled') {
        return {
          acceptedAt: input.now.toISOString(),
          eventRevision: Number(round.event_revision),
          playerIds: participants.map(({ player_id: playerId }) => playerId),
          roundId: round.id,
          status: 'canceled',
        };
      }
      if (round.status === 'completed') return null;

      const eventRevision = Number(round.event_revision) + 1;
      await transaction
        .updateTable('rounds')
        .set({
          ended_at: input.now.getTime() < round.starts_at.getTime() ? round.starts_at : input.now,
          event_revision: eventRevision,
          status: 'canceled',
        })
        .where('id', '=', input.roundId)
        .execute();
      await transaction
        .updateTable('infection_attempts')
        .set({ canceled_at: input.now, status: 'canceled' })
        .where('round_id', '=', input.roundId)
        .where('status', '=', 'pending')
        .execute();
      await transaction
        .insertInto('round_events')
        .values({
          actor_participant_id: null,
          event_type: 'round.canceled_by_operator',
          infection_attempt_id: null,
          occurred_at: input.now,
          payload: { reason: redactSensitiveText(input.reason) },
          request_id: input.requestId,
          revision: eventRevision,
          round_id: input.roundId,
          subject_participant_id: null,
        })
        .execute();
      await insertAudit(transaction, {
        action: 'admin.round_canceled',
        actorId: input.administratorAccountId,
        context: { reason: redactSensitiveText(input.reason) },
        now: input.now,
        requestId: input.requestId,
        subjectId: input.roundId,
        subjectType: 'round',
      });
      return {
        acceptedAt: input.now.toISOString(),
        eventRevision,
        playerIds: participants.map(({ player_id: playerId }) => playerId),
        roundId: input.roundId,
        status: 'canceled',
      };
    });
  }

  getRoundReadiness(roundId: string): Promise<RoundReadiness | null> {
    return this.database.transaction().execute(async (transaction) => {
      const round = await transaction
        .selectFrom('rounds')
        .select(['id'])
        .where('id', '=', roundId)
        .executeTakeFirst();
      if (round === undefined) return null;
      return calculateReadiness(transaction, roundId, this.options);
    });
  }

  async createGeneralInvite(input: {
    readonly administratorAccountId: string;
    readonly expiresAt: Date;
    readonly idempotencyKey: string;
    readonly maximumUses: number;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<CreateGeneralInviteResult> {
    return this.database.transaction().execute(async (transaction) => {
      const round = await transaction
        .selectFrom('rounds')
        .select(['id', 'status'])
        .where('id', '=', input.roundId)
        .forUpdate()
        .executeTakeFirst();
      if (round === undefined) return { kind: 'not-found' };
      if (round.status !== 'scheduled') return { kind: 'not-scheduled' };
      const previous = await transaction
        .selectFrom('general_round_invitations')
        .select(['id'])
        .where('round_id', '=', input.roundId)
        .where('created_by_account_id', '=', input.administratorAccountId)
        .where('idempotency_key', '=', input.idempotencyKey)
        .executeTakeFirst();
      if (previous !== undefined) return { kind: 'already-created' };

      const code = randomBytes(32).toString('base64url');
      const inserted = await transaction
        .insertInto('general_round_invitations')
        .values({
          code_hash: hash(code),
          created_by_account_id: input.administratorAccountId,
          expires_at: input.expiresAt,
          idempotency_key: input.idempotencyKey,
          maximum_uses: input.maximumUses,
          revoked_at: null,
          revoked_reason: null,
          round_id: input.roundId,
          use_count: 0,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await insertAudit(transaction, {
        action: 'admin.general_invite_created',
        actorId: input.administratorAccountId,
        context: { maximumUses: input.maximumUses },
        now: input.now,
        requestId: input.requestId,
        subjectId: inserted.id,
        subjectType: 'general_round_invitation',
      });
      return { kind: 'created', invite: { ...mapGeneralInvite(inserted), code } };
    });
  }

  async listGeneralInvites(roundId: string): Promise<readonly GeneralInviteRecord[]> {
    const rows = await this.database
      .selectFrom('general_round_invitations')
      .selectAll()
      .where('round_id', '=', roundId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(100)
      .execute();
    return rows.map(mapGeneralInvite);
  }

  async revokeGeneralInvite(input: {
    readonly administratorAccountId: string;
    readonly inviteId: string;
    readonly now: Date;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<GeneralInviteRecord | null> {
    return this.database.transaction().execute(async (transaction) => {
      const invite = await transaction
        .selectFrom('general_round_invitations')
        .selectAll()
        .where('id', '=', input.inviteId)
        .where('round_id', '=', input.roundId)
        .forUpdate()
        .executeTakeFirst();
      if (invite === undefined) return null;
      if (invite.revoked_at !== null) return mapGeneralInvite(invite);
      const reason = redactSensitiveText(input.reason);
      const updated = await transaction
        .updateTable('general_round_invitations')
        .set({ revoked_at: input.now, revoked_reason: reason })
        .where('id', '=', invite.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await insertAudit(transaction, {
        action: 'admin.general_invite_revoked',
        actorId: input.administratorAccountId,
        context: { reason },
        now: input.now,
        requestId: input.requestId,
        subjectId: invite.id,
        subjectType: 'general_round_invitation',
      });
      return mapGeneralInvite(updated);
    });
  }

  async listRounds(input: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: string;
  }): Promise<{
    readonly page: { readonly nextCursor: string | null };
    readonly rounds: readonly AdminRoundRecord[];
  }> {
    const cursor = input.cursor === undefined ? null : decodeCursor(input.cursor);
    let query = this.database.selectFrom('rounds').selectAll();
    if (input.status !== undefined) query = query.where('status', '=', input.status as RoundStatus);
    if (cursor !== null) {
      query = query.where((expressions) =>
        expressions.or([
          expressions('starts_at', '<', cursor.startsAt),
          expressions.and([
            expressions('starts_at', '=', cursor.startsAt),
            expressions('id', '>', cursor.id),
          ]),
        ]),
      );
    }
    const rows = await query
      .orderBy('starts_at', 'desc')
      .orderBy('id', 'asc')
      .limit(input.limit + 1)
      .execute();
    const selected = rows.slice(0, input.limit);
    const rounds = await Promise.all(selected.map((round) => mapAdminRound(this.database, round)));
    const last = selected.at(-1);
    return {
      page: {
        nextCursor:
          rows.length > input.limit && last !== undefined
            ? encodeCursor({ id: last.id, startsAt: last.starts_at })
            : null,
      },
      rounds,
    };
  }

  async getRound(roundId: string): Promise<AdminRoundRecord | null> {
    const round = await this.database
      .selectFrom('rounds')
      .selectAll()
      .where('id', '=', roundId)
      .executeTakeFirst();
    if (round === undefined) return null;
    const [mapped, readiness] = await Promise.all([
      mapAdminRound(this.database, round),
      calculateReadiness(this.database, roundId, this.options),
    ]);
    return { ...mapped, readiness };
  }

  async listPlayers(input: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: string;
  }): Promise<{
    readonly page: { readonly nextCursor: string | null };
    readonly players: readonly AdminPlayerRecord[];
  }> {
    let query = this.database
      .selectFrom('players')
      .innerJoin('accounts', 'accounts.id', 'players.account_id')
      .innerJoin('round_participants', 'round_participants.player_id', 'players.id')
      .select([
        'accounts.status as account_status',
        'players.display_name',
        'players.id as player_id',
        sql<Date>`min(round_participants.joined_at)`.as('joined_at'),
      ])
      .groupBy(['accounts.status', 'players.display_name', 'players.id']);
    if (input.cursor !== undefined) query = query.where('players.id', '>', input.cursor);
    if (input.status !== undefined) {
      query = query.where(
        'accounts.status',
        '=',
        input.status as AdminPlayerRecord['accountStatus'],
      );
    }
    const rows = await query
      .orderBy('players.id', 'asc')
      .limit(input.limit + 1)
      .execute();
    const selected = rows.slice(0, input.limit);
    const players = await Promise.all(
      selected.map(async (row) => {
        const [activeRounds, reports] = await Promise.all([
          this.database
            .selectFrom('round_participants')
            .innerJoin('rounds', 'rounds.id', 'round_participants.round_id')
            .select(({ fn }) => fn.countAll<number>().as('count'))
            .where('round_participants.player_id', '=', row.player_id)
            .where('rounds.status', 'in', ['scheduled', 'active'])
            .executeTakeFirstOrThrow(),
          this.database
            .selectFrom('abuse_reports')
            .select(({ fn }) => fn.countAll<number>().as('count'))
            .where('reported_player_id', '=', row.player_id)
            .executeTakeFirstOrThrow(),
        ]);
        return {
          accountStatus: row.account_status,
          activeRoundCount: Number(activeRounds.count),
          displayName: row.display_name,
          joinedAt: databaseDate(row.joined_at).toISOString(),
          playerId: row.player_id,
          reportCount: Number(reports.count),
        };
      }),
    );
    return {
      page: {
        nextCursor:
          rows.length > input.limit && selected.at(-1) !== undefined
            ? (selected.at(-1)?.player_id ?? null)
            : null,
      },
      players,
    };
  }
}

export function createPostgresRoundOperationsRepository(
  pool: pg.Pool,
  options: RoundOperationsRepositoryOptions,
): PostgresRoundOperationsRepository {
  return new PostgresRoundOperationsRepository(createDatabase(pool), options);
}

async function calculateReadiness(
  executor: Executor,
  roundId: string,
  options: RoundOperationsRepositoryOptions,
): Promise<RoundReadiness> {
  const participants = await executor
    .selectFrom('round_participants')
    .innerJoin('players', 'players.id', 'round_participants.player_id')
    .innerJoin('accounts', 'accounts.id', 'players.account_id')
    .leftJoin('round_forfeits', 'round_forfeits.participant_id', 'round_participants.id')
    .select(['accounts.id as account_id', 'accounts.status', 'round_forfeits.id as forfeit_id'])
    .where('round_participants.round_id', '=', roundId)
    .execute();
  let eligible = 0;
  let pushReady = 0;
  for (const participant of participants) {
    if (participant.status !== 'active' || participant.forfeit_id !== null) continue;
    const [eligibility, consent, withdrawal, device] = await Promise.all([
      executor
        .selectFrom('adult_eligibility_decisions')
        .select(['status'])
        .where('account_id', '=', participant.account_id)
        .orderBy('recorded_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst(),
      executor
        .selectFrom('account_consents')
        .select(['privacy_version', 'recorded_at', 'terms_version'])
        .where('account_id', '=', participant.account_id)
        .orderBy('recorded_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst(),
      executor
        .selectFrom('consent_withdrawals')
        .select(['id'])
        .where('account_id', '=', participant.account_id)
        .orderBy('withdrawn_at', 'desc')
        .executeTakeFirst(),
      executor
        .selectFrom('devices')
        .select(['id'])
        .where('account_id', '=', participant.account_id)
        .where('revoked_at', 'is', null)
        .executeTakeFirst(),
    ]);
    const currentConsent =
      consent !== undefined &&
      consent.privacy_version === options.privacyVersion &&
      consent.terms_version === options.termsVersion &&
      (withdrawal === undefined ||
        databaseDate(consent.recorded_at).getTime() >
          (await latestWithdrawalTime(executor, participant.account_id)));
    if (eligibility?.status === 'eligible' && currentConsent) {
      eligible += 1;
      if (device !== undefined) pushReady += 1;
    }
  }
  const forfeited = participants.filter(({ forfeit_id: forfeitId }) => forfeitId !== null).length;
  return {
    eligible,
    forfeited,
    joined: participants.length,
    pushReady,
    total: participants.length,
  };
}

async function latestWithdrawalTime(executor: Executor, accountId: string): Promise<number> {
  const withdrawal = await executor
    .selectFrom('consent_withdrawals')
    .select(['withdrawn_at'])
    .where('account_id', '=', accountId)
    .orderBy('withdrawn_at', 'desc')
    .executeTakeFirst();
  return withdrawal === undefined ? Number.NEGATIVE_INFINITY : withdrawal.withdrawn_at.getTime();
}

async function mapAdminRound(
  executor: Executor,
  round: {
    readonly ended_at: Date | null;
    readonly event_revision: number;
    readonly final_stand_ends_at: Date | null;
    readonly final_stand_started_at: Date | null;
    readonly id: string;
    readonly name: string;
    readonly safety_ends_at: Date | null;
    readonly starts_at: Date;
    readonly status: RoundStatus;
    readonly winner_player_id: string | null;
    readonly winning_side: WinningSide | null;
  },
): Promise<AdminRoundRecord> {
  const participants = await executor
    .selectFrom('round_participants')
    .leftJoin('round_forfeits', 'round_forfeits.participant_id', 'round_participants.id')
    .select(['round_participants.state'])
    .where('round_participants.round_id', '=', round.id)
    .where('round_forfeits.id', 'is', null)
    .execute();
  return {
    endedAt: round.ended_at?.toISOString() ?? null,
    eventRevision: Number(round.event_revision),
    finalStandEndsAt: round.final_stand_ends_at?.toISOString() ?? null,
    finalStandStartedAt: round.final_stand_started_at?.toISOString() ?? null,
    id: round.id,
    name: round.name,
    participantCount: participants.length,
    safetyEndsAt: round.safety_ends_at?.toISOString() ?? null,
    startsAt: round.starts_at.toISOString(),
    status: round.status,
    survivorCount: participants.filter(({ state }) => state === 'survivor').length,
    winnerPlayerId: round.winner_player_id,
    winningSide: round.winning_side,
    zombieCount: participants.filter(
      ({ state }) => state === 'zombie_active' || state === 'zombie_incubating',
    ).length,
  };
}

function mapGeneralInvite(invite: {
  readonly created_at: unknown;
  readonly expires_at: Date;
  readonly id: string;
  readonly maximum_uses: number;
  readonly revoked_at: Date | null;
  readonly round_id: string;
  readonly use_count: number;
}): GeneralInviteRecord {
  return {
    createdAt: databaseDate(invite.created_at).toISOString(),
    expiresAt: invite.expires_at.toISOString(),
    id: invite.id,
    maximumUses: invite.maximum_uses,
    revokedAt: invite.revoked_at?.toISOString() ?? null,
    roundId: invite.round_id,
    useCount: invite.use_count,
  };
}

async function insertAudit(
  executor: Executor,
  input: {
    readonly action: string;
    readonly actorId: string;
    readonly context: Record<string, boolean | number | string | null>;
    readonly now: Date;
    readonly requestId: string;
    readonly subjectId: string;
    readonly subjectType: string;
  },
): Promise<void> {
  await executor
    .insertInto('security_audits')
    .values({
      action: input.action,
      actor_id: input.actorId,
      actor_type: 'admin',
      outcome: 'accepted',
      redacted_context: input.context,
      request_id: input.requestId,
      subject_id: input.subjectId,
      subject_type: input.subjectType,
    })
    .execute();
}

function hash(value: string): Uint8Array {
  return createHash('sha256').update(value, 'utf8').digest();
}

function redactSensitiveText(value: string): string {
  return value
    .replace(coordinatePair, '[location redacted]')
    .replace(labeledCoordinate, '[location redacted]');
}

interface RoundCursor {
  readonly id: string;
  readonly startsAt: Date;
}

function encodeCursor(cursor: RoundCursor): string {
  return Buffer.from(
    JSON.stringify({ id: cursor.id, startsAt: cursor.startsAt.toISOString() }),
    'utf8',
  ).toString('base64url');
}

function decodeCursor(value: string): RoundCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    if (typeof parsed.id !== 'string' || typeof parsed.startsAt !== 'string') return null;
    const startsAt = new Date(parsed.startsAt);
    return Number.isFinite(startsAt.getTime()) ? { id: parsed.id, startsAt } : null;
  } catch {
    return null;
  }
}

function databaseDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  throw new TypeError('Database timestamp was not a valid instant');
}
