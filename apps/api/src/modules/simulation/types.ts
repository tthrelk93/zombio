import type { AuthenticatedSessionPrincipal } from '../admin/types';

export type SimulatedParticipantState =
  'survivor' | 'infection_pending' | 'zombie_incubating' | 'zombie_active' | 'forfeited';

export interface SimulatedParticipantView {
  readonly id: string;
  readonly displayName: string;
  readonly state: SimulatedParticipantState;
  readonly zone: string;
  readonly lastMovedAt: string | null;
  readonly simulated: true;
}

export interface SimulationStateView {
  readonly roundId: string;
  readonly now: string;
  readonly seed: number;
  readonly participants: readonly SimulatedParticipantView[];
}

export interface SimulationStore {
  readonly environment: 'development' | 'production';
  getSimulationState(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly roundId: string;
  }): Promise<SimulationStateView | null>;
  setSimulationSeed(input: {
    readonly administratorAccountId: string;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
    readonly seed: number;
  }): Promise<SimulationStateView | null>;
  advanceSimulationClock(input: {
    readonly administratorAccountId: string;
    readonly milliseconds: number;
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
  }): Promise<SimulationStateView | null>;
  addSimulatedParticipant(input: {
    readonly administratorAccountId: string;
    readonly displayName: string;
    readonly initialState: 'survivor' | 'zombie_active';
    readonly now: Date;
    readonly requestId: string;
    readonly roundId: string;
    readonly zone: string;
  }): Promise<SimulatedParticipantView | null>;
  moveSimulatedParticipant(input: {
    readonly administratorAccountId: string;
    readonly direction: 'north' | 'south' | 'east' | 'west' | 'stay';
    readonly now: Date;
    readonly participantId: string;
    readonly reason: string;
    readonly requestId: string;
    readonly roundId: string;
    readonly stepMeters: number;
  }): Promise<SimulatedParticipantView | null>;
}

export type SimulationPrincipal = AuthenticatedSessionPrincipal;
