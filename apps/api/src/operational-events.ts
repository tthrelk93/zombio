import { writeOperationalEvent, type OperationalEventSink } from '@zombio/contracts';

type ApiOperationalFailure =
  | 'deletion-worker'
  | 'expo-receipt-worker'
  | 'final-stand-timer'
  | 'game-timer'
  | 'location-reconciliation'
  | 'notification-worker'
  | 'retention-worker'
  | 'safety-timer'
  | 'startup';

const EVENT_BY_OPERATION = {
  'deletion-worker': 'api.deletion-worker.failed',
  'expo-receipt-worker': 'api.expo-receipt-worker.failed',
  'final-stand-timer': 'api.final-stand-timer.failed',
  'game-timer': 'api.game-timer.failed',
  'location-reconciliation': 'api.location-reconciliation.failed',
  'notification-worker': 'api.notification-worker.failed',
  'retention-worker': 'api.retention-worker.failed',
  'safety-timer': 'api.safety-timer.failed',
  startup: 'api.startup.failed',
} as const;

export function writeApiOperationalFailure(
  operation: ApiOperationalFailure,
  sink: OperationalEventSink = process.stderr,
): void {
  if (operation === 'startup') {
    sink.write(
      `${JSON.stringify({
        schemaVersion: 1,
        component: 'api',
        event: EVENT_BY_OPERATION.startup,
        operation,
        outcome: 'failed',
        retryable: false,
      })}\n`,
    );
    return;
  }
  writeOperationalEvent(sink, {
    component: 'api',
    event: EVENT_BY_OPERATION[operation],
    operation,
    outcome: 'failed',
    retryable: true,
  });
}
