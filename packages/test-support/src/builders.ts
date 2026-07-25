import {
  GAME_RULES,
  type Account,
  type Participant,
  type RoundSummary,
} from '@zombio/contracts';
import { FakeClock } from './clock.js';
import { DeterministicIdSequence } from './ids.js';

export interface FixtureContext {
  clock: FakeClock;
  ids: DeterministicIdSequence;
}

export function createFixtureContext(): FixtureContext {
  return {
    clock: new FakeClock(),
    ids: new DeterministicIdSequence(),
  };
}

export function buildAccount(
  context: FixtureContext,
  overrides: Partial<Account> = {},
): Account {
  const id = context.ids.next() as Account['id'];
  return {
    id,
    handle: `player_${id.slice(-4)}`,
    displayName: 'Test Player',
    status: 'active',
    createdAt: context.clock.now().toISOString(),
    ...overrides,
  };
}

export function buildRound(
  context: FixtureContext,
  overrides: Partial<RoundSummary> = {},
): RoundSummary {
  return {
    id: context.ids.next() as RoundSummary['id'],
    name: 'Deterministic Test Round',
    status: 'active',
    startsAt: context.clock.now().toISOString(),
    endedAt: null,
    participantCount: 0,
    survivorCount: 0,
    rules: {
      proximityDistanceMeters: GAME_RULES.proximityDistanceMeters,
      infectionReversalWindowMs: GAME_RULES.infectionReversalWindowMs,
      reversalImmunityDurationMs: GAME_RULES.reversalImmunityDurationMs,
      zombieIncubationDurationMs: GAME_RULES.zombieIncubationDurationMs,
    },
    ...overrides,
  };
}

export function buildParticipant(
  context: FixtureContext,
  round: RoundSummary,
  account: Account,
  overrides: Partial<Participant> = {},
): Participant {
  return {
    id: context.ids.next() as Participant['id'],
    roundId: round.id,
    accountId: account.id,
    handle: account.handle,
    role: 'survivor',
    status: 'active',
    joinedAt: context.clock.now().toISOString(),
    infectedAt: null,
    canInfectAt: null,
    immuneUntil: null,
    ...overrides,
  };
}
