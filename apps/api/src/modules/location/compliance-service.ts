import {
  dueLocationComplianceEvents,
  type LocationClock,
  type LocationComplianceState,
} from '@zombio/location';

export interface LocationComplianceSignalSink {
  emit(input: {
    readonly participantId: string;
    readonly roundId: string;
    readonly type: 'location_warning' | 'location_forfeit';
    readonly stage?: 'one_minute' | 'four_minutes';
    readonly occurredAt: Date;
  }): Promise<void>;
}

export class LocationComplianceService {
  constructor(
    private readonly signals: LocationComplianceSignalSink,
    private readonly clock: LocationClock,
  ) {}

  async evaluate(input: {
    readonly participantId: string;
    readonly roundId: string;
    readonly state: LocationComplianceState;
  }): Promise<readonly ('one_minute' | 'four_minutes' | 'forfeit')[]> {
    const occurredAt = this.clock.now();
    const events = dueLocationComplianceEvents(input.state, occurredAt);
    for (const event of events) {
      if (event.type === 'location_warning') {
        await this.signals.emit({
          participantId: input.participantId,
          roundId: input.roundId,
          type: event.type,
          stage: event.stage,
          occurredAt,
        });
      } else {
        await this.signals.emit({
          participantId: input.participantId,
          roundId: input.roundId,
          type: event.type,
          occurredAt,
        });
      }
    }
    return events.map((event) =>
      event.type === 'location_forfeit' ? 'forfeit' : event.stage,
    );
  }
}
