import type { AdministratorAccess } from '../admin/access';
import { redactSensitiveText } from '../admin/service';
import { ApiModuleError } from '../auth/errors';
import type { Clock } from '../auth/tokens';
import type {
  SimulatedParticipantView,
  SimulationPrincipal,
  SimulationStateView,
  SimulationStore,
} from './types';

function validation(message: string): never {
  throw new ApiModuleError('VALIDATION_FAILED', message, 400);
}

function notFound(message: string): never {
  throw new ApiModuleError('RESOURCE_NOT_FOUND', message, 404);
}

export class SimulationService {
  constructor(
    private readonly dependencies: {
      readonly access: AdministratorAccess;
      readonly clock: Clock;
      readonly store: SimulationStore;
    },
  ) {}

  async getState(principal: SimulationPrincipal, roundId: string): Promise<SimulationStateView> {
    const administrator = await this.authorize(principal, 'simulation.read');
    const state = await this.dependencies.store.getSimulationState({
      administratorAccountId: administrator.accountId,
      now: this.dependencies.clock.now(),
      roundId,
    });
    return state ?? notFound('The development round was not found');
  }

  async setSeed(
    principal: SimulationPrincipal,
    roundId: string,
    seed: number,
    requestId: string,
  ): Promise<SimulationStateView> {
    if (!Number.isSafeInteger(seed) || seed < 0)
      validation('The simulation seed must be a non-negative safe integer');
    const administrator = await this.authorize(principal, 'simulation.seed');
    const state = await this.dependencies.store.setSimulationSeed({
      administratorAccountId: administrator.accountId,
      now: this.dependencies.clock.now(),
      requestId,
      roundId,
      seed,
    });
    return state ?? notFound('The development round was not found');
  }

  async advanceClock(
    principal: SimulationPrincipal,
    roundId: string,
    milliseconds: number,
    requestId: string,
  ): Promise<SimulationStateView> {
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 1 || milliseconds > 31_536_000_000) {
      validation('Clock advancement must be between one millisecond and one year');
    }
    const administrator = await this.authorize(principal, 'simulation.clock');
    const state = await this.dependencies.store.advanceSimulationClock({
      administratorAccountId: administrator.accountId,
      milliseconds,
      now: this.dependencies.clock.now(),
      requestId,
      roundId,
    });
    return state ?? notFound('The development round was not found');
  }

  async addParticipant(
    principal: SimulationPrincipal,
    roundId: string,
    input: {
      readonly displayName: string;
      readonly initialState: 'survivor' | 'zombie_active';
      readonly zone: string;
    },
    requestId: string,
  ): Promise<SimulatedParticipantView> {
    const displayName = input.displayName.trim();
    const zone = input.zone.trim();
    if (displayName.length < 1 || displayName.length > 40 || zone.length < 1 || zone.length > 100) {
      validation('The simulated participant is invalid');
    }
    const administrator = await this.authorize(principal, 'simulation.participant.add');
    const participant = await this.dependencies.store.addSimulatedParticipant({
      administratorAccountId: administrator.accountId,
      displayName,
      initialState: input.initialState,
      now: this.dependencies.clock.now(),
      requestId,
      roundId,
      zone,
    });
    return participant ?? notFound('The development round was not found');
  }

  async moveParticipant(
    principal: SimulationPrincipal,
    roundId: string,
    participantId: string,
    input: {
      readonly direction: 'north' | 'south' | 'east' | 'west' | 'stay';
      readonly reason: string;
      readonly stepMeters: number;
    },
    requestId: string,
  ): Promise<SimulatedParticipantView> {
    if (
      !Number.isSafeInteger(input.stepMeters) ||
      input.stepMeters < 0 ||
      input.stepMeters > 1_000
    ) {
      validation('Simulated movement must be between 0 and 1,000 whole meters');
    }
    const reason = redactSensitiveText(input.reason.trim());
    if (reason.length < 1 || reason.length > 1_000) validation('An audit reason is required');
    const administrator = await this.authorize(principal, 'simulation.participant.move');
    const participant = await this.dependencies.store.moveSimulatedParticipant({
      administratorAccountId: administrator.accountId,
      direction: input.direction,
      now: this.dependencies.clock.now(),
      participantId,
      reason,
      requestId,
      roundId,
      stepMeters: input.stepMeters,
    });
    return participant ?? notFound('The simulated participant was not found');
  }

  private async authorize(principal: SimulationPrincipal, action: string) {
    const administrator = await this.dependencies.access.authorize(principal, action);
    if (this.dependencies.store.environment !== 'development') {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'Development simulation is unavailable', 404);
    }
    return administrator;
  }
}
