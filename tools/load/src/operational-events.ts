import { writeOperationalEvent, type OperationalEventSink } from '@zombio/contracts';

export function writeLoadOperationalFailure(
  operation: 'service-load' | 'simulation-load',
  sink: OperationalEventSink = process.stderr,
): void {
  writeOperationalEvent(sink, {
    component: 'load',
    event: operation === 'service-load' ? 'load.service.failed' : 'load.simulation.failed',
    operation,
    outcome: 'failed',
    retryable: false,
  });
}
