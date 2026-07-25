import type { ParticipantId, ProximityGrant, RoundId } from '@zombio/contracts';
import type { FixtureContext } from './builders.js';

export interface SimulatedProximityEvent {
  roundId: RoundId;
  firstParticipantId: ParticipantId;
  secondParticipantId: ParticipantId;
  observedAt: string;
  withinInfectionRange: boolean;
}

export function buildSimulatedProximityEvent(
  context: FixtureContext,
  input: Omit<
    SimulatedProximityEvent,
    'observedAt' | 'withinInfectionRange'
  > & {
    withinInfectionRange?: boolean;
  },
): SimulatedProximityEvent {
  return {
    ...input,
    observedAt: context.clock.now().toISOString(),
    withinInfectionRange: input.withinInfectionRange ?? true,
  };
}

export function buildProximityGrant(
  context: FixtureContext,
  event: SimulatedProximityEvent,
): ProximityGrant {
  return {
    id: context.ids.next() as ProximityGrant['id'],
    roundId: event.roundId,
    actorParticipantId: event.firstParticipantId,
    targetParticipantId: event.secondParticipantId,
    expiresAt: new Date(context.clock.now().getTime() + 15_000).toISOString(),
    token: 'test-token-that-is-long-enough-for-contract-validation',
  };
}
