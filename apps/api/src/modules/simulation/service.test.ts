import { describe, expect, it, vi } from 'vitest';

import { ManualClock } from '@zombio/test-support';

import { AdministratorAccess } from '../admin/access';
import type { AuthenticatedSessionPrincipal } from '../admin/types';
import { SimulationService } from './service';
import type { SimulationStore } from './types';

const ACCOUNT_ID = '10000000-0000-4000-8000-000000000001';
const ROUND_ID = '20000000-0000-4000-8000-000000000001';
const PARTICIPANT_ID = '30000000-0000-4000-8000-000000000001';
const PRINCIPAL: AuthenticatedSessionPrincipal = {
  accountId: ACCOUNT_ID,
  accountStatus: 'active',
  adultEligible: true,
  currentConsent: true,
  playerId: '40000000-0000-4000-8000-000000000001',
  sessionId: '50000000-0000-4000-8000-000000000001',
};
const PARTICIPANT = {
  id: PARTICIPANT_ID,
  displayName: 'Sim One',
  state: 'survivor' as const,
  zone: 'North field',
  lastMovedAt: null,
  simulated: true as const,
};

function store(environment: 'development' | 'production'): SimulationStore {
  return {
    environment,
    getSimulationState: vi.fn(async (input) => ({
      roundId: input.roundId,
      now: input.now.toISOString(),
      seed: 0,
      participants: [],
    })),
    setSimulationSeed: vi.fn(async (input) => ({
      roundId: input.roundId,
      now: input.now.toISOString(),
      seed: input.seed,
      participants: [],
    })),
    advanceSimulationClock: vi.fn(async (input) => ({
      roundId: input.roundId,
      now: new Date(input.now.getTime() + input.milliseconds).toISOString(),
      seed: 0,
      participants: [],
    })),
    addSimulatedParticipant: vi.fn(async () => PARTICIPANT),
    moveSimulatedParticipant: vi.fn(async () => PARTICIPANT),
  };
}

function service(simulationStore: SimulationStore): SimulationService {
  const clock = new ManualClock(new Date('2026-07-27T20:00:00.000Z'));
  const access = new AdministratorAccess(
    {
      clock,
      store: {
        findAdministratorIdentity: async () => ({
          id: ACCOUNT_ID,
          email: 'administrator@example.test',
          displayName: 'Administrator',
          role: 'administrator',
        }),
      },
    },
    [ACCOUNT_ID],
  );
  return new SimulationService({ access, clock, store: simulationStore });
}

describe('SimulationService', () => {
  it('keeps every simulation control unavailable outside an explicit development repository', async () => {
    const simulationStore = store('production');
    await expect(service(simulationStore).getState(PRINCIPAL, ROUND_ID)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      statusCode: 404,
    });
    expect(simulationStore.getSimulationState).not.toHaveBeenCalled();
  });

  it('redacts the mandatory movement reason before storing development movement', async () => {
    const simulationStore = store('development');
    await service(simulationStore).moveParticipant(
      PRINCIPAL,
      ROUND_ID,
      PARTICIPANT_ID,
      { direction: 'north', reason: 'move from 37.7749,-122.4194', stepMeters: 10 },
      'movement-request',
    );
    expect(simulationStore.moveSimulatedParticipant).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'move from [location redacted]' }),
    );
  });
});
