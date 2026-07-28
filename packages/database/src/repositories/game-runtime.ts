import { randomUUID } from 'node:crypto';

import {
  GAME_RULES,
  type InfectionStatus,
  type ParticipantState,
  type RoundStatus,
  type WinningSide,
} from '@zombio/contracts';
import { Kysely, PostgresDialect, type Transaction } from 'kysely';
import type pg from 'pg';

import type { Database } from '../schema';

type DatabaseTransaction = Transaction<Database>;
type RuntimeForfeitReason = 'connectivity' | 'player_request' | 'safety';

type CommandRejectionReason =
  | 'round_not_scheduled'
  | 'round_not_active'
  | 'participant_not_found'
  | 'same_participant'
  | 'attacker_not_eligible'
  | 'target_not_eligible'
  | 'target_immune'
  | 'infection_already_pending'
  | 'infection_not_found'
  | 'infection_already_resolved'
  | 'reversal_window_closed'
  | 'participant_already_forfeited';

interface RuntimeParticipantSnapshot {
  readonly participantId: string;
  readonly playerId: string;
  readonly state: ParticipantState;
  readonly isInitialZombie: boolean;
  readonly infectedAt: number | null;
  readonly immunityEndsAt: number | null;
  readonly incubationEndsAt: number | null;
  readonly pendingInfectionAttemptId: string | null;
  readonly conversionSequence: number | null;
  readonly forfeitedAt: number | null;
  readonly forfeitReason:
    | 'location_timeout'
    | 'safety_block'
    | 'account_deletion'
    | 'admin'
    | 'voluntary'
    | 'other'
    | null;
}

interface RuntimeInfectionSnapshot {
  readonly id: string;
  readonly attackerParticipantId: string;
  readonly targetParticipantId: string;
  readonly proximityEvidenceId: string;
  readonly status: InfectionStatus;
  readonly acceptedAt: number;
  readonly acceptedSequence: number;
  readonly reversalDeadline: number;
  readonly reversedAt: number | null;
  readonly confirmedAt: number | null;
}

interface RoundSnapshot {
  readonly id: string;
  readonly ruleVersion: 'milestone-1-v1';
  readonly status: RoundStatus;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly selectionSeed: number | null;
  readonly initialZombieParticipantId: string | null;
  readonly safetyEndsAt: number | null;
  readonly finalStandStartedAt: number | null;
  readonly finalStandEndsAt: number | null;
  readonly finalStandSurvivorParticipantId: string | null;
  readonly finalStandSurvivorPlayerId: string | null;
  readonly participants: readonly RuntimeParticipantSnapshot[];
  readonly infections: readonly RuntimeInfectionSnapshot[];
  readonly winnerParticipantId: string | null;
  readonly winnerPlayerId: string | null;
  readonly winningSide: WinningSide | null;
  readonly conclusionReason: 'final_stand' | 'safety_cutoff' | null;
  readonly outcome: 'winner' | 'no-winner' | null;
  readonly revision: number;
  readonly lastEventAt: number | null;
  readonly appliedCommandIds: readonly string[];
}

interface EventEnvelope {
  readonly roundId: string;
  readonly commandId: string;
  readonly revision: number;
  readonly occurredAt: number;
}

type GameEvent =
  | (EventEnvelope & {
      readonly type: 'round.started';
      readonly seed: number;
      readonly algorithm: 'mulberry32-stable-player-v1';
      readonly initialZombieParticipantId: string;
      readonly safetyEndsAt: number;
    })
  | (EventEnvelope & {
      readonly type: 'round.canceled';
      readonly reason: 'not_enough_participants';
    })
  | (EventEnvelope & {
      readonly type: 'infection.started';
      readonly attemptId: string;
      readonly attackerParticipantId: string;
      readonly targetParticipantId: string;
      readonly proximityEvidenceId: string;
      readonly reversalDeadline: number;
    })
  | (EventEnvelope & {
      readonly type: 'infection.reversed';
      readonly attemptId: string;
      readonly targetParticipantId: string;
      readonly immunityEndsAt: number;
    })
  | (EventEnvelope & {
      readonly type: 'infection.confirmed';
      readonly attemptId: string;
      readonly targetParticipantId: string;
      readonly incubationEndsAt: number;
    })
  | (EventEnvelope & {
      readonly type: 'incubation.completed';
      readonly participantId: string;
    })
  | (EventEnvelope & {
      readonly type: 'participant.forfeited';
      readonly participantId: string;
      readonly reason: NonNullable<RuntimeParticipantSnapshot['forfeitReason']>;
      readonly canceledInfectionAttemptId: string | null;
    })
  | (EventEnvelope & {
      readonly type: 'round.final_stand_started';
      readonly survivorParticipantId: string;
      readonly survivorPlayerId: string;
      readonly endsAt: number;
      readonly safetyEndsAt: number;
    })
  | (EventEnvelope & {
      readonly type: 'round.concluded';
      readonly outcome: 'winner' | 'no-winner';
      readonly winnerParticipantId: string | null;
      readonly winnerPlayerId: string | null;
      readonly winningSide: WinningSide | null;
      readonly reason: 'final_stand' | 'safety_cutoff';
    })
  | (EventEnvelope & {
      readonly type: 'command.rejected';
      readonly commandType:
        | 'round.start'
        | 'infection.start'
        | 'infection.reverse'
        | 'participant.forfeit'
        | 'time.advance';
      readonly reason: CommandRejectionReason;
    })
  | (EventEnvelope & { readonly type: 'time.advanced' });

type GameCommand =
  | {
      readonly type: 'round.start';
      readonly commandId: string;
      readonly at: number;
      readonly seed: number;
    }
  | {
      readonly type: 'infection.start';
      readonly commandId: string;
      readonly at: number;
      readonly attemptId: string;
      readonly attackerParticipantId: string;
      readonly targetParticipantId: string;
      readonly proximityEvidenceId: string;
    }
  | {
      readonly type: 'infection.reverse';
      readonly commandId: string;
      readonly at: number;
      readonly infectionAttemptId: string;
    }
  | {
      readonly type: 'participant.forfeit';
      readonly commandId: string;
      readonly at: number;
      readonly participantId: string;
      readonly reason: NonNullable<RuntimeParticipantSnapshot['forfeitReason']>;
    }
  | { readonly type: 'time.advance'; readonly commandId: string; readonly at: number };

interface GameTransition {
  readonly state: RoundSnapshot;
  readonly events: readonly GameEvent[];
  readonly commandStatus: 'applied' | 'duplicate' | 'rejected';
  readonly rejectionReason: CommandRejectionReason | null;
}

export interface RuntimeGameEngine {
  apply(state: RoundSnapshot, command: GameCommand): GameTransition;
}

export type RuntimeRejectionReason =
  | CommandRejectionReason
  | 'idempotency_conflict'
  | 'not_authorized'
  | 'not_found'
  | 'proximity_invalid'
  | 'rate_limited'
  | 'runtime_state_invalid';

export interface InfectionAttemptView {
  readonly id: string;
  readonly roundId: string;
  readonly status: InfectionStatus;
  readonly attemptedAt: string;
  readonly reversalDeadline: string;
  readonly reversedAt: string | null;
  readonly confirmedAt: string | null;
}

export type PersistedGameEvent = GameEvent & { readonly eventId: string };

export interface RuntimeMutation {
  readonly kind: 'applied' | 'duplicate' | 'rejected';
  readonly rejectionReason: RuntimeRejectionReason | null;
  readonly events: readonly PersistedGameEvent[];
  readonly state: RoundSnapshot | null;
}

export interface RuntimeInfectionMutation extends RuntimeMutation {
  readonly attempt: InfectionAttemptView | null;
}

export interface RuntimeDeadline {
  readonly kind: 'round-start' | 'state-transition';
  readonly roundId: string;
  readonly dueAt: Date;
}

interface RoundRow {
  readonly id: string;
  readonly status: RoundSnapshot['status'];
  readonly starts_at: Date;
  readonly ended_at: Date | null;
  readonly winner_player_id: string | null;
  readonly winning_side: WinningSide | null;
  readonly safety_ends_at: Date | null;
  readonly final_stand_started_at: Date | null;
  readonly final_stand_ends_at: Date | null;
  readonly final_stand_survivor_player_id: string | null;
  readonly event_revision: number;
}

interface EventRow {
  readonly event_type: string;
  readonly infection_attempt_id: string | null;
  readonly occurred_at: Date;
  readonly payload: unknown;
  readonly request_id: string | null;
  readonly revision: number;
  readonly subject_participant_id: string | null;
}

const NOTIFICATION_LIFETIME_MS = 24 * 60 * 60_000;

function createInitialRound(
  roundId: string,
  safetyEndsAt: number,
  participants: readonly { readonly participantId: string; readonly playerId: string }[],
): RoundSnapshot {
  return {
    id: roundId,
    ruleVersion: 'milestone-1-v1',
    status: 'scheduled',
    startedAt: null,
    endedAt: null,
    selectionSeed: null,
    initialZombieParticipantId: null,
    safetyEndsAt,
    finalStandStartedAt: null,
    finalStandEndsAt: null,
    finalStandSurvivorParticipantId: null,
    finalStandSurvivorPlayerId: null,
    participants: participants.map((participant) => ({
      ...participant,
      state: 'survivor',
      isInitialZombie: false,
      infectedAt: null,
      immunityEndsAt: null,
      incubationEndsAt: null,
      pendingInfectionAttemptId: null,
      conversionSequence: null,
      forfeitedAt: null,
      forfeitReason: null,
    })),
    infections: [],
    winnerParticipantId: null,
    winnerPlayerId: null,
    winningSide: null,
    conclusionReason: null,
    outcome: null,
    revision: 0,
    lastEventAt: null,
    appliedCommandIds: [],
  };
}

function validDate(value: Date, label: string): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new RangeError(`${label} must be a valid instant`);
  }
}

function validPositiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer`);
  }
}

function databaseDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

// Generated timestamps in the sealed schema expose a nested ColumnType as the
// write type. PostgreSQL still receives a Date at runtime.
function generatedTimestamp(value: Date): never {
  return value as never;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function stringField(value: unknown, field: string): string | null {
  const candidate = asRecord(value)[field];
  return typeof candidate === 'string' ? candidate : null;
}

function numberField(value: unknown, field: string): number | null {
  const candidate = asRecord(value)[field];
  return typeof candidate === 'number' && Number.isSafeInteger(candidate) ? candidate : null;
}

function forfeitReason(
  reason: RuntimeForfeitReason,
): 'location_timeout' | 'safety_block' | 'voluntary' {
  switch (reason) {
    case 'connectivity':
      return 'location_timeout';
    case 'player_request':
      return 'voluntary';
    case 'safety':
      return 'safety_block';
  }
}

function attemptView(
  roundId: string,
  attempt: RoundSnapshot['infections'][number],
): InfectionAttemptView {
  return {
    id: attempt.id,
    roundId,
    status: attempt.status,
    attemptedAt: new Date(attempt.acceptedAt).toISOString(),
    reversalDeadline: new Date(attempt.reversalDeadline).toISOString(),
    reversedAt: attempt.reversedAt === null ? null : new Date(attempt.reversedAt).toISOString(),
    confirmedAt: attempt.confirmedAt === null ? null : new Date(attempt.confirmedAt).toISOString(),
  };
}

function findAttempt(state: RoundSnapshot, attemptId: string): InfectionAttemptView | null {
  const attempt = state.infections.find(({ id }) => id === attemptId);
  return attempt === undefined ? null : attemptView(state.id, attempt);
}

function rebaseTransition(transition: GameTransition, revisionOffset: number): GameTransition {
  if (revisionOffset === 0) return transition;
  const events = transition.events.map((event) => ({
    ...event,
    revision: event.revision + revisionOffset,
  })) as readonly GameEvent[];
  return {
    ...transition,
    events,
    state: {
      ...transition.state,
      revision: transition.state.revision + revisionOffset,
    },
  };
}

function eventParticipants(event: GameEvent): {
  readonly actorParticipantId: string | null;
  readonly subjectParticipantId: string | null;
  readonly infectionAttemptId: string | null;
} {
  switch (event.type) {
    case 'infection.started':
      return {
        actorParticipantId: event.attackerParticipantId,
        subjectParticipantId: event.targetParticipantId,
        infectionAttemptId: event.attemptId,
      };
    case 'infection.reversed':
    case 'infection.confirmed':
      return {
        actorParticipantId: null,
        subjectParticipantId: event.targetParticipantId,
        infectionAttemptId: event.attemptId,
      };
    case 'incubation.completed':
      return {
        actorParticipantId: null,
        subjectParticipantId: event.participantId,
        infectionAttemptId: null,
      };
    case 'participant.forfeited':
      return {
        actorParticipantId: event.participantId,
        subjectParticipantId: event.participantId,
        infectionAttemptId: event.canceledInfectionAttemptId,
      };
    case 'round.final_stand_started':
      return {
        actorParticipantId: null,
        subjectParticipantId: event.survivorParticipantId,
        infectionAttemptId: null,
      };
    case 'round.started':
    case 'round.canceled':
    case 'round.concluded':
    case 'command.rejected':
    case 'time.advanced':
      return {
        actorParticipantId: null,
        subjectParticipantId: null,
        infectionAttemptId: null,
      };
  }
}

function notificationRecipients(event: GameEvent, state: RoundSnapshot): readonly string[] {
  switch (event.type) {
    case 'infection.started':
      return [event.targetParticipantId];
    case 'infection.reversed':
    case 'infection.confirmed': {
      const infection = state.infections.find(({ id }) => id === event.attemptId);
      return infection === undefined
        ? [event.targetParticipantId]
        : [infection.attackerParticipantId, infection.targetParticipantId];
    }
    case 'incubation.completed':
      return [event.participantId];
    case 'round.started':
    case 'round.canceled':
    case 'round.final_stand_started':
    case 'round.concluded':
      return state.participants.map(({ participantId }) => participantId);
    case 'participant.forfeited':
    case 'command.rejected':
    case 'time.advanced':
      return [];
  }
}

function notificationPayload(
  event: GameEvent,
  eventId: string,
  playerId: string,
  state: RoundSnapshot,
): {
  readonly notificationType: string;
  readonly payload: Readonly<Record<string, unknown>>;
} | null {
  const base = { version: 1, notificationId: eventId, roundId: event.roundId } as const;
  switch (event.type) {
    case 'round.started':
      return {
        notificationType: event.type,
        payload: {
          ...base,
          type: event.type,
          safetyEndsAt: new Date(event.safetyEndsAt).toISOString(),
        },
      };
    case 'round.canceled':
      return {
        notificationType: 'round.ended',
        payload: {
          ...base,
          type: 'round.ended',
          endedAt: new Date(event.occurredAt).toISOString(),
          outcome: 'canceled',
        },
      };
    case 'infection.started':
      return {
        notificationType: event.type,
        payload: {
          ...base,
          type: event.type,
          infectionAttemptId: event.attemptId,
          reversalDeadline: new Date(event.reversalDeadline).toISOString(),
        },
      };
    case 'infection.reversed':
    case 'infection.confirmed':
      return {
        notificationType: event.type,
        payload: {
          ...base,
          type: event.type,
          infectionAttemptId: event.attemptId,
          resolvedAt: new Date(event.occurredAt).toISOString(),
        },
      };
    case 'incubation.completed':
      return {
        notificationType: 'incubation.complete',
        payload: {
          ...base,
          type: 'incubation.complete',
          eligibleAt: new Date(event.occurredAt).toISOString(),
        },
      };
    case 'round.final_stand_started':
      return {
        notificationType: event.type,
        payload: {
          ...base,
          type: event.type,
          finalStandStartedAt: new Date(event.occurredAt).toISOString(),
          finalStandEndsAt: new Date(event.endsAt).toISOString(),
          safetyEndsAt: new Date(event.safetyEndsAt).toISOString(),
        },
      };
    case 'round.concluded':
      return {
        notificationType: 'round.ended',
        payload: {
          ...base,
          type: 'round.ended',
          endedAt: new Date(event.occurredAt).toISOString(),
          outcome:
            event.winningSide === null
              ? 'canceled'
              : event.winnerPlayerId === playerId
                ? 'winner'
                : 'infected',
          winningSide: event.winningSide,
          finalStandStartedAt:
            state.finalStandStartedAt === null
              ? null
              : new Date(state.finalStandStartedAt).toISOString(),
          finalStandEndsAt:
            state.finalStandEndsAt === null ? null : new Date(state.finalStandEndsAt).toISOString(),
          ...(state.safetyEndsAt === null
            ? {}
            : { safetyEndsAt: new Date(state.safetyEndsAt).toISOString() }),
        },
      };
    case 'participant.forfeited':
    case 'command.rejected':
    case 'time.advanced':
      return null;
  }
}

export class PostgresGameRuntimeRepository {
  constructor(
    private readonly database: Kysely<Database>,
    private readonly engine: RuntimeGameEngine,
  ) {}

  async startRound(input: {
    readonly roundId: string;
    readonly commandId: string;
    readonly now: Date;
    readonly seed: number;
  }): Promise<RuntimeMutation> {
    validDate(input.now, 'now');
    return this.database.transaction().execute(async (transaction) => {
      const round = await this.lockRound(transaction, input.roundId);
      if (round === null) return this.rejected(null, 'not_found');

      if (round.status !== 'scheduled') {
        const state = await this.loadState(transaction, round);
        return state.appliedCommandIds.includes(input.commandId)
          ? this.duplicate(state)
          : this.rejected(state, 'round_not_scheduled');
      }

      const participants = await transaction
        .selectFrom('round_participants')
        .select(['id', 'player_id'])
        .where('round_id', '=', input.roundId)
        .orderBy('player_id')
        .forUpdate()
        .execute();
      const eligible: typeof participants = [];
      for (const participant of participants) {
        if (await this.isEligibleParticipant(transaction, participant.id)) {
          eligible.push(participant);
        }
      }
      const ineligibleIds = participants
        .filter(({ id }) => !eligible.some((candidate) => candidate.id === id))
        .map(({ id }) => id);
      if (ineligibleIds.length > 0) {
        await transaction
          .deleteFrom('round_participants')
          .where('id', 'in', ineligibleIds)
          .execute();
      }

      const initial = createInitialRound(
        input.roundId,
        (
          round.safety_ends_at ??
          new Date(round.starts_at.getTime() + GAME_RULES.maximumRoundDurationMs)
        ).getTime(),
        eligible.map(({ id, player_id: playerId }) => ({
          participantId: id,
          playerId,
        })),
      );
      const transition = rebaseTransition(
        this.engine.apply(initial, {
          type: 'round.start',
          at: input.now.getTime(),
          commandId: input.commandId,
          seed: input.seed,
        }),
        Number(round.event_revision),
      );
      const events = await this.persistTransition(transaction, transition, new Map());
      return this.fromTransition(transition, events);
    });
  }

  async startInfection(input: {
    readonly attackerPlayerId: string;
    readonly commandId: string;
    readonly idempotencyKey: string;
    readonly minimumIntervalMs: number;
    readonly now: Date;
    readonly opaqueTokenHash: Uint8Array;
    readonly roundId: string;
  }): Promise<RuntimeInfectionMutation> {
    validDate(input.now, 'now');
    validPositiveInteger(input.minimumIntervalMs, 'minimumIntervalMs');
    if (input.opaqueTokenHash.byteLength !== 32) {
      throw new RangeError('opaqueTokenHash must contain 32 bytes');
    }

    return this.database.transaction().execute(async (transaction) => {
      const round = await this.lockRound(transaction, input.roundId);
      if (round === null) return this.rejectedInfection(null, 'not_found');
      if (round.status !== 'active') {
        const state = await this.loadState(transaction, round);
        return this.rejectedInfection(state, 'round_not_active');
      }
      const state = await this.loadState(transaction, round);
      const priorCommand = state.appliedCommandIds.includes(input.commandId);
      if (priorCommand) {
        const existing = await transaction
          .selectFrom('infection_attempts')
          .select('id')
          .where('round_id', '=', input.roundId)
          .where('created_by_idempotency_key', '=', input.idempotencyKey)
          .executeTakeFirst();
        return {
          ...this.duplicate(state),
          attempt: existing === undefined ? null : findAttempt(state, existing.id),
        };
      }

      const attacker = state.participants.find(
        ({ playerId }) => playerId === input.attackerPlayerId,
      );
      if (
        attacker === undefined ||
        !(await this.isEligibleParticipant(transaction, attacker.participantId))
      ) {
        return this.rejectedInfection(state, 'not_authorized');
      }

      const capability = await transaction
        .selectFrom('proximity_evidence')
        .selectAll()
        .where('opaque_token_hash', '=', input.opaqueTokenHash)
        .forUpdate()
        .executeTakeFirst();
      const existing = await transaction
        .selectFrom('infection_attempts')
        .selectAll()
        .where('round_id', '=', input.roundId)
        .where('created_by_idempotency_key', '=', input.idempotencyKey)
        .executeTakeFirst();
      if (existing !== undefined) {
        if (
          capability === undefined ||
          existing.attacker_participant_id !== attacker.participantId ||
          existing.proximity_evidence_id !== capability.id
        ) {
          return this.rejectedInfection(state, 'idempotency_conflict');
        }
        return {
          ...this.duplicate(state),
          attempt: findAttempt(state, existing.id),
        };
      }
      if (
        capability === undefined ||
        capability.round_id !== input.roundId ||
        capability.attacker_participant_id !== attacker.participantId ||
        !capability.verified_within_threshold ||
        capability.consumed_at !== null ||
        databaseDate(capability.expires_at).getTime() <= input.now.getTime()
      ) {
        return this.rejectedInfection(state, 'proximity_invalid');
      }

      const target = state.participants.find(
        ({ participantId }) => participantId === capability.target_participant_id,
      );
      if (
        target === undefined ||
        !(await this.isEligibleParticipant(transaction, target.participantId)) ||
        (await this.hasSafetyExclusion(transaction, attacker.playerId, target.playerId))
      ) {
        return this.rejectedInfection(state, 'not_authorized');
      }

      const lastAttempt = await transaction
        .selectFrom('infection_attempts')
        .select('attempted_at')
        .where('attacker_participant_id', '=', attacker.participantId)
        .orderBy('attempted_at', 'desc')
        .executeTakeFirst();
      if (
        lastAttempt !== undefined &&
        input.now.getTime() - databaseDate(lastAttempt.attempted_at).getTime() <
          input.minimumIntervalMs
      ) {
        return this.rejectedInfection(state, 'rate_limited');
      }

      const attemptId = randomUUID();
      const transition = this.engine.apply(state, {
        type: 'infection.start',
        at: input.now.getTime(),
        commandId: input.commandId,
        attemptId,
        attackerParticipantId: attacker.participantId,
        targetParticipantId: target.participantId,
        proximityEvidenceId: capability.id,
      });
      if (transition.commandStatus === 'applied') {
        const consumed = await transaction
          .updateTable('proximity_evidence')
          .set({ consumed_at: input.now })
          .where('id', '=', capability.id)
          .where('consumed_at', 'is', null)
          .executeTakeFirst();
        if (consumed.numUpdatedRows !== 1n) {
          return this.rejectedInfection(state, 'proximity_invalid');
        }
      }
      const keys = new Map<string, string>();
      keys.set(attemptId, input.idempotencyKey);
      const events = await this.persistTransition(transaction, transition, keys);
      return {
        ...this.fromTransition(transition, events),
        attempt: findAttempt(transition.state, attemptId),
      };
    });
  }

  async reverseInfection(input: {
    readonly attemptId: string;
    readonly commandId: string;
    readonly now: Date;
    readonly playerId: string;
  }): Promise<RuntimeInfectionMutation> {
    validDate(input.now, 'now');
    return this.database.transaction().execute(async (transaction) => {
      const infectionReference = await transaction
        .selectFrom('infection_attempts')
        .select(['round_id', 'target_participant_id'])
        .where('id', '=', input.attemptId)
        .executeTakeFirst();
      if (infectionReference === undefined) return this.rejectedInfection(null, 'not_found');
      const round = await this.lockRound(transaction, infectionReference.round_id);
      if (round === null) return this.rejectedInfection(null, 'not_found');
      const infection = await transaction
        .selectFrom('infection_attempts')
        .select(['round_id', 'target_participant_id'])
        .where('id', '=', input.attemptId)
        .forUpdate()
        .executeTakeFirst();
      if (infection === undefined) return this.rejectedInfection(null, 'not_found');
      const state = await this.loadState(transaction, round);
      if (state.appliedCommandIds.includes(input.commandId)) {
        return {
          ...this.duplicate(state),
          attempt: findAttempt(state, input.attemptId),
        };
      }
      const target = state.participants.find(
        ({ participantId }) => participantId === infection.target_participant_id,
      );
      if (
        target === undefined ||
        target.playerId !== input.playerId ||
        !(await this.isEligibleParticipant(transaction, target.participantId))
      ) {
        return this.rejectedInfection(state, 'not_authorized');
      }

      const transition = this.engine.apply(state, {
        type: 'infection.reverse',
        at: input.now.getTime(),
        commandId: input.commandId,
        infectionAttemptId: input.attemptId,
      });
      const events = await this.persistTransition(transaction, transition, new Map());
      return {
        ...this.fromTransition(transition, events),
        attempt: findAttempt(transition.state, input.attemptId),
      };
    });
  }

  async forfeitParticipant(input: {
    readonly commandId: string;
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: RuntimeForfeitReason;
    readonly roundId: string;
  }): Promise<RuntimeMutation> {
    validDate(input.now, 'now');
    return this.database.transaction().execute(async (transaction) => {
      const round = await this.lockRound(transaction, input.roundId);
      if (round === null) return this.rejected(null, 'not_found');
      const state = await this.loadState(transaction, round);
      const participant = state.participants.find(({ playerId }) => playerId === input.playerId);
      if (participant === undefined) return this.rejected(state, 'participant_not_found');
      const existing = await transaction
        .selectFrom('round_forfeits')
        .select(['idempotency_key', 'reason'])
        .where('participant_id', '=', participant.participantId)
        .executeTakeFirst();
      if (existing !== undefined) {
        return existing.idempotency_key === input.idempotencyKey && existing.reason === input.reason
          ? this.duplicate(state)
          : this.rejected(state, 'idempotency_conflict');
      }

      const transition = this.engine.apply(state, {
        type: 'participant.forfeit',
        at: input.now.getTime(),
        commandId: input.commandId,
        participantId: participant.participantId,
        reason: forfeitReason(input.reason),
      });
      if (transition.commandStatus === 'applied') {
        await transaction
          .insertInto('round_forfeits')
          .values({
            participant_id: participant.participantId,
            reason: input.reason,
            idempotency_key: input.idempotencyKey,
            forfeited_at: generatedTimestamp(input.now),
          })
          .execute();
      }
      const events = await this.persistTransition(transaction, transition, new Map());
      return this.fromTransition(transition, events);
    });
  }

  async advanceTime(input: {
    readonly commandId: string;
    readonly now: Date;
    readonly roundId: string;
  }): Promise<RuntimeMutation> {
    validDate(input.now, 'now');
    return this.database.transaction().execute(async (transaction) => {
      const round = await this.lockRound(transaction, input.roundId);
      if (round === null) return this.rejected(null, 'not_found');
      const state = await this.loadState(transaction, round);
      if (state.appliedCommandIds.includes(input.commandId)) return this.duplicate(state);
      if (state.status !== 'active') return this.rejected(state, 'round_not_active');
      const transition = this.engine.apply(state, {
        type: 'time.advance',
        at: input.now.getTime(),
        commandId: input.commandId,
      });
      const events = await this.persistTransition(transaction, transition, new Map());
      return this.fromTransition(transition, events);
    });
  }

  async listPendingDeadlines(limit: number): Promise<readonly RuntimeDeadline[]> {
    validPositiveInteger(limit, 'limit');
    const [rounds, safetyDeadlines, finalStandDeadlines, infections, incubations] =
      await Promise.all([
        this.database
          .selectFrom('rounds')
          .select(['id', 'starts_at'])
          .where('status', '=', 'scheduled')
          .orderBy('starts_at')
          .limit(limit)
          .execute(),
        this.database
          .selectFrom('rounds')
          .select(['id', 'safety_ends_at'])
          .where('status', '=', 'active')
          .where('safety_ends_at', 'is not', null)
          .orderBy('safety_ends_at')
          .limit(limit)
          .$narrowType<{ safety_ends_at: Date }>()
          .execute(),
        this.database
          .selectFrom('rounds')
          .select(['id', 'final_stand_ends_at'])
          .where('status', '=', 'active')
          .where('final_stand_ends_at', 'is not', null)
          .orderBy('final_stand_ends_at')
          .limit(limit)
          .$narrowType<{ final_stand_ends_at: Date }>()
          .execute(),
        this.database
          .selectFrom('infection_attempts as infection')
          .innerJoin('rounds as round', 'round.id', 'infection.round_id')
          .select(['infection.round_id', 'infection.reversal_deadline'])
          .where('infection.status', '=', 'pending')
          .where('round.status', '=', 'active')
          .orderBy('infection.reversal_deadline')
          .limit(limit)
          .execute(),
        this.database
          .selectFrom('round_participants as participant')
          .innerJoin('rounds as round', 'round.id', 'participant.round_id')
          .select(['participant.round_id', 'participant.incubation_ends_at'])
          .where('participant.state', '=', 'zombie_incubating')
          .where('participant.incubation_ends_at', 'is not', null)
          .where('round.status', '=', 'active')
          .orderBy('participant.incubation_ends_at')
          .limit(limit)
          .$narrowType<{ incubation_ends_at: Date }>()
          .execute(),
      ]);
    return [
      ...rounds.map((round) => ({
        kind: 'round-start' as const,
        roundId: round.id,
        dueAt: databaseDate(round.starts_at),
      })),
      ...safetyDeadlines.map((round) => ({
        kind: 'state-transition' as const,
        roundId: round.id,
        dueAt: databaseDate(round.safety_ends_at),
      })),
      ...finalStandDeadlines.map((round) => ({
        kind: 'state-transition' as const,
        roundId: round.id,
        dueAt: databaseDate(round.final_stand_ends_at),
      })),
      ...infections.map((infection) => ({
        kind: 'state-transition' as const,
        roundId: infection.round_id,
        dueAt: databaseDate(infection.reversal_deadline),
      })),
      ...incubations.map((incubation) => ({
        kind: 'state-transition' as const,
        roundId: incubation.round_id,
        dueAt: databaseDate(incubation.incubation_ends_at),
      })),
    ]
      .sort((left, right) => left.dueAt.getTime() - right.dueAt.getTime())
      .filter(
        (deadline, index, all) =>
          all.findIndex(
            (candidate) =>
              candidate.kind === deadline.kind &&
              candidate.roundId === deadline.roundId &&
              candidate.dueAt.getTime() === deadline.dueAt.getTime(),
          ) === index,
      )
      .slice(0, limit);
  }

  private rejected(state: RoundSnapshot | null, reason: RuntimeRejectionReason): RuntimeMutation {
    return { kind: 'rejected', rejectionReason: reason, events: [], state };
  }

  private rejectedInfection(
    state: RoundSnapshot | null,
    reason: RuntimeRejectionReason,
  ): RuntimeInfectionMutation {
    return { ...this.rejected(state, reason), attempt: null };
  }

  private duplicate(state: RoundSnapshot): RuntimeMutation {
    return { kind: 'duplicate', rejectionReason: null, events: [], state };
  }

  private fromTransition(
    transition: GameTransition,
    events: readonly PersistedGameEvent[],
  ): RuntimeMutation {
    return {
      kind:
        transition.commandStatus === 'applied'
          ? 'applied'
          : transition.commandStatus === 'duplicate'
            ? 'duplicate'
            : 'rejected',
      rejectionReason: transition.rejectionReason,
      events,
      state: transition.state,
    };
  }

  private async lockRound(
    transaction: DatabaseTransaction,
    roundId: string,
  ): Promise<RoundRow | null> {
    const round = await transaction
      .selectFrom('rounds')
      .select([
        'id',
        'status',
        'starts_at',
        'ended_at',
        'winner_player_id',
        'winning_side',
        'safety_ends_at',
        'final_stand_started_at',
        'final_stand_ends_at',
        'final_stand_survivor_player_id',
        'event_revision',
      ])
      .where('id', '=', roundId)
      .forUpdate()
      .executeTakeFirst();
    return round === undefined
      ? null
      : {
          ...round,
          event_revision: Number(round.event_revision),
          starts_at: databaseDate(round.starts_at),
          ended_at: round.ended_at === null ? null : databaseDate(round.ended_at),
          safety_ends_at: round.safety_ends_at === null ? null : databaseDate(round.safety_ends_at),
          final_stand_started_at:
            round.final_stand_started_at === null
              ? null
              : databaseDate(round.final_stand_started_at),
          final_stand_ends_at:
            round.final_stand_ends_at === null ? null : databaseDate(round.final_stand_ends_at),
        };
  }

  private async isEligibleParticipant(
    transaction: DatabaseTransaction,
    participantId: string,
  ): Promise<boolean> {
    const participant = await transaction
      .selectFrom('round_participants as participant')
      .innerJoin('players as player', 'player.id', 'participant.player_id')
      .innerJoin('accounts as account', 'account.id', 'player.account_id')
      .select(['account.id as account_id', 'account.status'])
      .where('participant.id', '=', participantId)
      .executeTakeFirst();
    if (participant === undefined || participant.status !== 'active') return false;
    const [eligibility, consent, withdrawal, forfeit] = await Promise.all([
      transaction
        .selectFrom('adult_eligibility_decisions')
        .select('status')
        .where('account_id', '=', participant.account_id)
        .orderBy('recorded_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst(),
      transaction
        .selectFrom('account_consents')
        .select('recorded_at')
        .where('account_id', '=', participant.account_id)
        .orderBy('recorded_at', 'desc')
        .executeTakeFirst(),
      transaction
        .selectFrom('consent_withdrawals')
        .select('withdrawn_at')
        .where('account_id', '=', participant.account_id)
        .orderBy('withdrawn_at', 'desc')
        .executeTakeFirst(),
      transaction
        .selectFrom('round_forfeits')
        .select('id')
        .where('participant_id', '=', participantId)
        .executeTakeFirst(),
    ]);
    return (
      eligibility?.status === 'eligible' &&
      consent !== undefined &&
      (withdrawal === undefined ||
        databaseDate(withdrawal.withdrawn_at).getTime() <
          databaseDate(consent.recorded_at).getTime()) &&
      forfeit === undefined
    );
  }

  private async hasSafetyExclusion(
    transaction: DatabaseTransaction,
    firstPlayerId: string,
    secondPlayerId: string,
  ): Promise<boolean> {
    const exclusion = await transaction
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

  private async loadState(
    transaction: DatabaseTransaction,
    round: RoundRow,
  ): Promise<RoundSnapshot> {
    const [participants, infections, forfeits, events] = await Promise.all([
      transaction
        .selectFrom('round_participants')
        .selectAll()
        .where('round_id', '=', round.id)
        .orderBy('player_id')
        .forUpdate()
        .execute(),
      transaction
        .selectFrom('infection_attempts')
        .selectAll()
        .where('round_id', '=', round.id)
        .orderBy('attempted_at')
        .forUpdate()
        .execute(),
      transaction
        .selectFrom('round_forfeits as forfeit')
        .innerJoin('round_participants as participant', 'participant.id', 'forfeit.participant_id')
        .select(['forfeit.participant_id', 'forfeit.reason', 'forfeit.forfeited_at'])
        .where('participant.round_id', '=', round.id)
        .execute(),
      transaction
        .selectFrom('round_events')
        .select([
          'event_type',
          'infection_attempt_id',
          'occurred_at',
          'payload',
          'request_id',
          'revision',
          'subject_participant_id',
        ])
        .where('round_id', '=', round.id)
        .orderBy('revision')
        .execute(),
    ]);
    const typedEvents: EventRow[] = events.map((event) => ({
      ...event,
      occurred_at: databaseDate(event.occurred_at),
      revision: Number(event.revision),
    }));
    const started = typedEvents.find(
      (event) =>
        event.event_type === 'round.started' &&
        stringField(event.payload, 'initialZombieParticipantId') !== null,
    );
    if ((round.status === 'active' || round.status === 'completed') && started === undefined) {
      throw new Error('Active round is missing authoritative initial-zombie state');
    }
    const initialZombieParticipantId =
      started === undefined ? null : stringField(started.payload, 'initialZombieParticipantId');
    const selectionSeed = started === undefined ? null : numberField(started.payload, 'seed');
    const pendingByTarget = new Map(
      infections
        .filter(({ status }) => status === 'pending')
        .map((infection) => [infection.target_participant_id, infection.id] as const),
    );
    const infectionSequence = new Map(
      typedEvents
        .filter(({ event_type }) => event_type === 'infection.started')
        .map((event) => [event.infection_attempt_id, event.revision] as const),
    );
    const conversionSequence = new Map(
      typedEvents
        .filter(({ event_type }) => event_type === 'infection.confirmed')
        .map((event) => [event.subject_participant_id, event.revision] as const),
    );
    const forfeitByParticipant = new Map(
      forfeits.map((forfeit) => [forfeit.participant_id, forfeit] as const),
    );
    const winner = participants.find(({ player_id }) => player_id === round.winner_player_id);
    const finalStandSurvivor = participants.find(
      ({ player_id }) => player_id === round.final_stand_survivor_player_id,
    );
    const conclusion = [...typedEvents]
      .reverse()
      .find(({ event_type: eventType }) => eventType === 'round.concluded');
    const conclusionReasonValue = stringField(conclusion?.payload, 'reason');
    const conclusionReason =
      conclusionReasonValue === 'final_stand' || conclusionReasonValue === 'safety_cutoff'
        ? conclusionReasonValue
        : null;
    const endedAt = round.ended_at?.getTime() ?? null;
    const safetyEndsAt =
      round.safety_ends_at?.getTime() ??
      (started === undefined
        ? null
        : started.occurred_at.getTime() + GAME_RULES.maximumRoundDurationMs);
    const lastEventAt = typedEvents.reduce<number | null>(
      (latest, event) => Math.max(latest ?? 0, event.occurred_at.getTime()),
      null,
    );

    return {
      id: round.id,
      ruleVersion: 'milestone-1-v1',
      status: round.status,
      startedAt: started?.occurred_at.getTime() ?? null,
      endedAt,
      selectionSeed,
      initialZombieParticipantId,
      safetyEndsAt,
      finalStandStartedAt: round.final_stand_started_at?.getTime() ?? null,
      finalStandEndsAt: round.final_stand_ends_at?.getTime() ?? null,
      finalStandSurvivorParticipantId: finalStandSurvivor?.id ?? null,
      finalStandSurvivorPlayerId: round.final_stand_survivor_player_id,
      participants: participants.map((participant) => {
        const forfeit = forfeitByParticipant.get(participant.id);
        return {
          participantId: participant.id,
          playerId: participant.player_id,
          state: participant.state,
          isInitialZombie: participant.id === initialZombieParticipantId,
          infectedAt: participant.infected_at?.getTime() ?? null,
          immunityEndsAt: participant.immunity_ends_at?.getTime() ?? null,
          incubationEndsAt: participant.incubation_ends_at?.getTime() ?? null,
          pendingInfectionAttemptId: pendingByTarget.get(participant.id) ?? null,
          conversionSequence: conversionSequence.get(participant.id) ?? null,
          forfeitedAt: forfeit === undefined ? null : databaseDate(forfeit.forfeited_at).getTime(),
          forfeitReason:
            forfeit === undefined
              ? null
              : forfeit.reason === 'player_request'
                ? 'voluntary'
                : forfeit.reason === 'safety'
                  ? 'safety_block'
                  : 'location_timeout',
        };
      }),
      infections: infections.map((infection) => ({
        id: infection.id,
        attackerParticipantId: infection.attacker_participant_id,
        targetParticipantId: infection.target_participant_id,
        proximityEvidenceId: infection.proximity_evidence_id,
        status: infection.status,
        acceptedAt: databaseDate(infection.attempted_at).getTime(),
        acceptedSequence: infectionSequence.get(infection.id) ?? 1,
        reversalDeadline: databaseDate(infection.reversal_deadline).getTime(),
        reversedAt: infection.reversed_at?.getTime() ?? null,
        confirmedAt: infection.confirmed_at?.getTime() ?? null,
      })),
      winnerParticipantId: winner?.id ?? null,
      winnerPlayerId: round.winner_player_id,
      winningSide: round.winning_side,
      conclusionReason,
      outcome:
        round.status === 'completed' && conclusionReason !== null
          ? winner === undefined
            ? 'no-winner'
            : 'winner'
          : null,
      revision: Number(round.event_revision),
      lastEventAt,
      appliedCommandIds: [
        ...new Set(
          typedEvents
            .map(({ request_id: requestId }) => requestId)
            .filter((requestId): requestId is string => requestId !== null),
        ),
      ],
    };
  }

  private async persistTransition(
    transaction: DatabaseTransaction,
    transition: GameTransition,
    newInfectionKeys: ReadonlyMap<string, string>,
  ): Promise<readonly PersistedGameEvent[]> {
    const state = transition.state;
    await transaction
      .updateTable('rounds')
      .set({
        status: state.status,
        ended_at: state.endedAt === null ? null : new Date(state.endedAt),
        winner_player_id: state.winnerPlayerId,
        winning_side: state.winningSide,
        safety_ends_at: state.safetyEndsAt === null ? null : new Date(state.safetyEndsAt),
        final_stand_started_at:
          state.finalStandStartedAt === null ? null : new Date(state.finalStandStartedAt),
        final_stand_ends_at:
          state.finalStandEndsAt === null ? null : new Date(state.finalStandEndsAt),
        final_stand_survivor_player_id: state.finalStandSurvivorPlayerId,
        event_revision: state.revision,
      })
      .where('id', '=', state.id)
      .execute();

    for (const participant of state.participants) {
      await transaction
        .updateTable('round_participants')
        .set({
          state: participant.state,
          infected_at: participant.infectedAt === null ? null : new Date(participant.infectedAt),
          immunity_ends_at:
            participant.immunityEndsAt === null ? null : new Date(participant.immunityEndsAt),
          incubation_ends_at:
            participant.incubationEndsAt === null ? null : new Date(participant.incubationEndsAt),
          revision: state.revision,
        })
        .where('id', '=', participant.participantId)
        .where('round_id', '=', state.id)
        .execute();
    }

    for (const infection of state.infections) {
      const existing = await transaction
        .selectFrom('infection_attempts')
        .select(['id', 'canceled_at'])
        .where('id', '=', infection.id)
        .executeTakeFirst();
      if (existing === undefined) {
        const idempotencyKey = newInfectionKeys.get(infection.id);
        if (idempotencyKey === undefined) {
          throw new Error(`Missing idempotency key for infection ${infection.id}`);
        }
        await transaction
          .insertInto('infection_attempts')
          .values({
            id: infection.id,
            round_id: state.id,
            attacker_participant_id: infection.attackerParticipantId,
            target_participant_id: infection.targetParticipantId,
            proximity_evidence_id: infection.proximityEvidenceId,
            status: infection.status,
            attempted_at: new Date(infection.acceptedAt),
            reversal_deadline: new Date(infection.reversalDeadline),
            reversed_at: infection.reversedAt === null ? null : new Date(infection.reversedAt),
            confirmed_at: infection.confirmedAt === null ? null : new Date(infection.confirmedAt),
            canceled_at:
              infection.status === 'canceled' && state.lastEventAt !== null
                ? new Date(state.lastEventAt)
                : null,
            created_by_idempotency_key: idempotencyKey,
          })
          .execute();
      } else {
        await transaction
          .updateTable('infection_attempts')
          .set({
            status: infection.status,
            reversed_at: infection.reversedAt === null ? null : new Date(infection.reversedAt),
            confirmed_at: infection.confirmedAt === null ? null : new Date(infection.confirmedAt),
            canceled_at:
              infection.status === 'canceled'
                ? (existing.canceled_at ??
                  (state.lastEventAt === null ? null : new Date(state.lastEventAt)))
                : null,
          })
          .where('id', '=', infection.id)
          .execute();
      }
    }

    const persisted: PersistedGameEvent[] = [];
    for (const event of transition.events) {
      const eventId = randomUUID();
      const participants = eventParticipants(event);
      await transaction
        .insertInto('round_events')
        .values({
          id: eventId,
          round_id: event.roundId,
          revision: event.revision,
          event_type: event.type,
          actor_participant_id: participants.actorParticipantId,
          subject_participant_id: participants.subjectParticipantId,
          infection_attempt_id: participants.infectionAttemptId,
          occurred_at: new Date(event.occurredAt),
          payload: event as never,
          request_id: event.commandId,
        })
        .execute();
      await this.enqueueNotifications(transaction, event, eventId, state);
      persisted.push({ ...event, eventId });
    }
    return persisted;
  }

  private async enqueueNotifications(
    transaction: DatabaseTransaction,
    event: GameEvent,
    eventId: string,
    state: RoundSnapshot,
  ): Promise<void> {
    const participantIds = notificationRecipients(event, state);
    if (participantIds.length === 0) return;
    const recipients = await transaction
      .selectFrom('round_participants as participant')
      .innerJoin('players as player', 'player.id', 'participant.player_id')
      .innerJoin('devices as device', 'device.account_id', 'player.account_id')
      .select(['device.id as device_id', 'player.id as player_id'])
      .where('participant.id', 'in', participantIds)
      .where('device.revoked_at', 'is', null)
      .execute();
    const expiryBase = Math.max(state.lastEventAt ?? event.occurredAt, event.occurredAt);
    for (const recipient of recipients) {
      const notification = notificationPayload(event, eventId, recipient.player_id, state);
      if (notification === null) continue;
      await transaction
        .insertInto('notification_outbox')
        .values({
          device_id: recipient.device_id,
          notification_type: notification.notificationType,
          payload: notification.payload as never,
          available_at: generatedTimestamp(new Date(event.occurredAt)),
          expires_at: new Date(expiryBase + NOTIFICATION_LIFETIME_MS),
        })
        .execute();
    }
  }
}

export function createPostgresGameRuntimeRepository(
  pool: pg.Pool,
  engine: RuntimeGameEngine,
): PostgresGameRuntimeRepository {
  return new PostgresGameRuntimeRepository(
    new Kysely<Database>({ dialect: new PostgresDialect({ pool }) }),
    engine,
  );
}
