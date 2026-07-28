import { randomUUID } from 'node:crypto';

import type { NearbyAlertSink } from './proximity-service';

export interface NearbyAlertRealtimePort {
  publishNearbyAlert(input: {
    readonly eventId: string;
    readonly recipientParticipantId: string;
    readonly roundId: string;
    readonly observedAt: Date;
    readonly expiresAt: Date;
  }): Promise<void>;
}

export interface NearbyAlertNotificationPort {
  enqueueNearbyAlert(input: {
    readonly eventId: string;
    readonly recipientParticipantId: string;
    readonly roundId: string;
    readonly observedAt: Date;
    readonly expiresAt: Date;
  }): Promise<number>;
}

export class PrivacySafeNearbyAlertSink implements NearbyAlertSink {
  constructor(
    private readonly realtime: NearbyAlertRealtimePort,
    private readonly notifications: NearbyAlertNotificationPort,
    private readonly createEventId: () => string = randomUUID,
  ) {}

  async emit(input: {
    readonly recipientParticipantId: string;
    readonly roundId: string;
    readonly observedAt: Date;
    readonly expiresAt: Date;
  }): Promise<void> {
    const alert = { ...input, eventId: this.createEventId() };
    await Promise.all([
      this.realtime.publishNearbyAlert(alert),
      this.notifications.enqueueNearbyAlert(alert),
    ]);
  }
}

export function createNearbyAlertSink(
  realtime: NearbyAlertRealtimePort,
  notifications: NearbyAlertNotificationPort,
): PrivacySafeNearbyAlertSink {
  return new PrivacySafeNearbyAlertSink(realtime, notifications);
}
