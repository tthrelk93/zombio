export const OPERATIONAL_EVENT_NAMES = [
  'api.game-timer.failed',
  'api.final-stand-timer.failed',
  'api.safety-timer.failed',
  'api.deletion-worker.failed',
  'api.retention-worker.failed',
  'api.expo-receipt-worker.failed',
  'api.location-reconciliation.failed',
  'api.notification-worker.failed',
  'load.service.failed',
  'load.simulation.failed',
] as const;

export type OperationalEventName = (typeof OPERATIONAL_EVENT_NAMES)[number];

export interface OperationalEvent {
  readonly component: 'api' | 'load';
  readonly event: OperationalEventName;
  readonly operation:
    | 'game-timer'
    | 'final-stand-timer'
    | 'safety-timer'
    | 'deletion-worker'
    | 'retention-worker'
    | 'expo-receipt-worker'
    | 'location-reconciliation'
    | 'notification-worker'
    | 'service-load'
    | 'simulation-load';
  readonly outcome: 'failed';
  readonly retryable: boolean;
}

export interface OperationalEventSink {
  write(value: string): unknown;
}

/**
 * Serializes only the fixed operational allowlist. Callers cannot add error
 * text, credentials, contact data, report contents, or location data.
 */
export function serializeOperationalEvent(event: OperationalEvent): string {
  return JSON.stringify({
    schemaVersion: 1,
    component: event.component,
    event: event.event,
    operation: event.operation,
    outcome: event.outcome,
    retryable: event.retryable,
  });
}

export function writeOperationalEvent(sink: OperationalEventSink, event: OperationalEvent): void {
  sink.write(`${serializeOperationalEvent(event)}\n`);
}
