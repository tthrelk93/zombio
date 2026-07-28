import type { ServerWebSocketMessage } from '@zombio/contracts';
import type { GameEvent, RoundSnapshot } from '@zombio/game-engine';

import type { GameRuntimeEventSink, GameRuntimeMutation, PersistedGameEvent } from './types';

export interface GameRealtimeDelivery {
  readonly audienceParticipantId: string | null;
  readonly message: ServerWebSocketMessage;
}

export interface GameRealtimeSubscriber {
  readonly participantId: string;
  send(message: ServerWebSocketMessage): Promise<void> | void;
}

function participantChanged(
  event: PersistedGameEvent,
  state: RoundSnapshot,
  participantId: string,
): GameRealtimeDelivery | null {
  const participant = state.participants.find(
    (candidate) => candidate.participantId === participantId,
  );
  if (participant === undefined) return null;
  return {
    audienceParticipantId: participantId,
    message: {
      version: 1,
      eventId: event.eventId,
      occurredAt: new Date(event.occurredAt).toISOString(),
      type: 'participant.changed',
      roundId: event.roundId,
      state: participant.state,
      immunityEndsAt:
        participant.immunityEndsAt === null
          ? null
          : new Date(participant.immunityEndsAt).toISOString(),
      incubationEndsAt:
        participant.incubationEndsAt === null
          ? null
          : new Date(participant.incubationEndsAt).toISOString(),
      revision: event.revision,
    },
  };
}

function infectionChanged(
  event: Extract<
    GameEvent,
    { type: 'infection.started' | 'infection.reversed' | 'infection.confirmed' }
  > & {
    readonly eventId: string;
  },
  state: RoundSnapshot,
): GameRealtimeDelivery | null {
  const infection = state.infections.find(({ id }) => id === event.attemptId);
  if (infection === undefined) return null;
  return {
    audienceParticipantId: null,
    message: {
      version: 1,
      eventId: event.eventId,
      occurredAt: new Date(event.occurredAt).toISOString(),
      type: event.type,
      roundId: event.roundId,
      infectionAttemptId: event.attemptId,
      reversalDeadline: new Date(infection.reversalDeadline).toISOString(),
      resolvedAt:
        event.type === 'infection.started' ? null : new Date(event.occurredAt).toISOString(),
    },
  };
}

export function gameRealtimeDeliveries(
  event: PersistedGameEvent,
  state: RoundSnapshot,
): readonly GameRealtimeDelivery[] {
  switch (event.type) {
    case 'infection.started':
    case 'infection.reversed':
    case 'infection.confirmed': {
      const changed = infectionChanged(event, state);
      const participant = participantChanged(event, state, event.targetParticipantId);
      return [changed, participant].filter(
        (delivery): delivery is GameRealtimeDelivery => delivery !== null,
      );
    }
    case 'incubation.completed': {
      const delivery = participantChanged(event, state, event.participantId);
      return delivery === null ? [] : [delivery];
    }
    case 'round.started': {
      const delivery = participantChanged(event, state, event.initialZombieParticipantId);
      return delivery === null ? [] : [delivery];
    }
    case 'round.canceled':
    case 'round.concluded':
      return [
        {
          audienceParticipantId: null,
          message: {
            version: 1,
            eventId: event.eventId,
            occurredAt: new Date(event.occurredAt).toISOString(),
            type: 'round.ended',
            roundId: event.roundId,
            winnerPlayerId: state.winnerPlayerId,
            revision: event.revision,
          },
        },
      ];
    case 'participant.forfeited':
    case 'command.rejected':
    case 'time.advanced':
      return [];
  }
}

export class GameRealtimeHub implements GameRuntimeEventSink {
  private readonly rounds = new Map<string, Set<GameRealtimeSubscriber>>();

  subscribe(roundId: string, subscriber: GameRealtimeSubscriber): () => void {
    const subscribers = this.rounds.get(roundId) ?? new Set<GameRealtimeSubscriber>();
    subscribers.add(subscriber);
    this.rounds.set(roundId, subscribers);
    return () => {
      subscribers.delete(subscriber);
      if (subscribers.size === 0) this.rounds.delete(roundId);
    };
  }

  async publish(mutation: GameRuntimeMutation): Promise<void> {
    if (mutation.state === null) return;
    const subscribers = this.rounds.get(mutation.state.id);
    if (subscribers === undefined) return;
    for (const event of mutation.events) {
      for (const delivery of gameRealtimeDeliveries(event, mutation.state)) {
        const recipients = [...subscribers].filter(
          ({ participantId }) =>
            delivery.audienceParticipantId === null ||
            delivery.audienceParticipantId === participantId,
        );
        await Promise.all(recipients.map(({ send }) => Promise.resolve(send(delivery.message))));
      }
    }
  }
}
