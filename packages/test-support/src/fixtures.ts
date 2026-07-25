import type { ParticipantState, RoundStatus } from '@zombio/contracts';

import { DeterministicIdFactory } from './ids';

export interface PlayerFixture {
  readonly accountId: string;
  readonly playerId: string;
  readonly displayName: string;
}

export interface ParticipantFixture {
  readonly participantId: string;
  readonly player: PlayerFixture;
  readonly state: ParticipantState;
}

export interface RoundFixture {
  readonly roundId: string;
  readonly name: string;
  readonly status: RoundStatus;
  readonly participants: readonly ParticipantFixture[];
}

export class ScenarioBuilder {
  private readonly ids: DeterministicIdFactory;
  private readonly participants: ParticipantFixture[] = [];

  constructor(namespace = 1) {
    this.ids = new DeterministicIdFactory(namespace);
  }

  addParticipant(displayName: string, state: ParticipantState = 'survivor'): this {
    const player: PlayerFixture = {
      accountId: this.ids.next(),
      playerId: this.ids.next(),
      displayName,
    };
    this.participants.push({ participantId: this.ids.next(), player, state });
    return this;
  }

  build(name = 'Deterministic round', status: RoundStatus = 'active'): RoundFixture {
    return {
      roundId: this.ids.next(),
      name,
      status,
      participants: this.participants.map((participant) => ({ ...participant })),
    };
  }
}
