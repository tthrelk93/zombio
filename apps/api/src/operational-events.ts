import { writeOperationalEvent, type OperationalEventSink } from '@zombio/contracts';

type ApiOperationalFailure = 'game-timer' | 'location-reconciliation' | 'notification-worker';

const EVENT_BY_OPERATION = {
  'game-timer': 'api.game-timer.failed',
  'location-reconciliation': 'api.location-reconciliation.failed',
  'notification-worker': 'api.notification-worker.failed',
} as const;

export function writeApiOperationalFailure(
  operation: ApiOperationalFailure,
  sink: OperationalEventSink = process.stderr,
): void {
  writeOperationalEvent(sink, {
    component: 'api',
    event: EVENT_BY_OPERATION[operation],
    operation,
    outcome: 'failed',
    retryable: true,
  });
}
