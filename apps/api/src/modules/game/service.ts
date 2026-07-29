import { createHash } from 'node:crypto';

import { LOCATION_POLICY } from '@zombio/location';

import { ApiModuleError } from '../auth/errors';
import type { SessionPrincipal } from '../auth/service';
import type { Clock } from '../auth/tokens';
import type {
  GameRuntimeEventSink,
  GameRuntimeInfectionMutation,
  GameRuntimeStore,
  GameTimerSink,
  InfectionAttemptView,
} from './types';
import { gameStateDeadlines } from './deadlines';

function tokenHash(token: string): Uint8Array {
  return createHash('sha256').update(token, 'utf8').digest();
}

function rejection(
  result: GameRuntimeInfectionMutation,
  operation: 'infection' | 'reversal',
): never {
  if (result.rejectionReason === 'rate_limited') {
    throw new ApiModuleError('RATE_LIMITED', 'The action is temporarily rate limited', 429, {
      retryable: true,
    });
  }
  if (result.rejectionReason === 'idempotency_conflict') {
    throw new ApiModuleError(
      'IDEMPOTENCY_CONFLICT',
      'The idempotency key was used for another request',
      409,
    );
  }
  if (result.rejectionReason === 'not_found') {
    throw new ApiModuleError(
      'RESOURCE_NOT_FOUND',
      'The requested game resource was not found',
      404,
    );
  }
  throw new ApiModuleError(
    'CONFLICT',
    operation === 'infection'
      ? 'The infection attempt was rejected'
      : 'The infection reversal was rejected',
    409,
  );
}

export class GameRuntimeService {
  constructor(
    private readonly dependencies: {
      readonly clock: Clock;
      readonly events: GameRuntimeEventSink;
      readonly locationPolicy?: {
        readonly afterMutation: (mutation: GameRuntimeInfectionMutation) => Promise<void>;
      };
      readonly store: GameRuntimeStore;
      readonly timers: GameTimerSink;
    },
  ) {}

  async startInfection(
    roundId: string,
    principal: SessionPrincipal,
    input: { readonly idempotencyKey: string; readonly proximityToken: string },
  ): Promise<InfectionAttemptView> {
    const result = await this.dependencies.store.startInfection({
      attackerPlayerId: principal.playerId,
      commandId: `infection:start:${principal.accountId}:${input.idempotencyKey}`,
      idempotencyKey: input.idempotencyKey,
      minimumIntervalMs: LOCATION_POLICY.infectionAttemptIntervalMs,
      now: this.dependencies.clock.now(),
      opaqueTokenHash: tokenHash(input.proximityToken),
      roundId,
    });
    await this.afterCommit(result);
    if (result.kind === 'rejected') rejection(result, 'infection');
    if (result.attempt === null) {
      throw new ApiModuleError('INTERNAL_ERROR', 'The infection result was incomplete', 500, {
        retryable: true,
      });
    }
    await this.dependencies.timers
      .schedule({
        kind: 'state-transition',
        roundId: result.attempt.roundId,
        dueAt: new Date(result.attempt.reversalDeadline),
      })
      .catch(() => undefined);
    return result.attempt;
  }

  async reverseInfection(
    attemptId: string,
    principal: SessionPrincipal,
    input: { readonly idempotencyKey: string },
  ): Promise<InfectionAttemptView> {
    const result = await this.dependencies.store.reverseInfection({
      attemptId,
      commandId: `infection:reverse:${principal.accountId}:${input.idempotencyKey}`,
      now: this.dependencies.clock.now(),
      playerId: principal.playerId,
    });
    await this.afterCommit(result);
    if (result.kind === 'rejected') rejection(result, 'reversal');
    if (result.attempt === null) {
      throw new ApiModuleError('INTERNAL_ERROR', 'The reversal result was incomplete', 500, {
        retryable: true,
      });
    }
    return result.attempt;
  }

  async publishCommitted(result: GameRuntimeInfectionMutation): Promise<void> {
    await this.afterCommit(result);
  }

  private async afterCommit(result: GameRuntimeInfectionMutation): Promise<void> {
    await this.dependencies.locationPolicy?.afterMutation(result);
    await Promise.all(
      gameStateDeadlines(result.state).map((deadline) =>
        this.dependencies.timers.schedule(deadline),
      ),
    ).catch(() => undefined);
    if (result.events.length > 0 && result.state !== null) {
      await this.dependencies.events.publish(result).catch(() => undefined);
    }
  }
}
