import { RETENTION, type MaintenanceCommand } from '@zombio/contracts';

import type { DeletionWorker, RetentionWorker } from './workers';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const MAINTENANCE_SCHEDULE = {
  deletions: { everyMs: MINUTE_MS },
  'deletion-receipts': { everyMs: DAY_MS },
  'idempotency-records': { everyMs: HOUR_MS },
  notifications: { everyMs: HOUR_MS },
  'round-records': { everyMs: DAY_MS },
  'abuse-reports': { everyMs: DAY_MS },
  'security-audits': {
    everyMs: DAY_MS,
    retentionMs: RETENTION.securityAuditMs,
  },
  sessions: { everyMs: HOUR_MS },
} as const satisfies Record<
  MaintenanceCommand,
  { readonly everyMs: number; readonly retentionMs?: number }
>;

export interface MaintenanceSchedulerHandle {
  stop(): void;
}

export function startMaintenanceScheduler(
  workers: { readonly deletion: DeletionWorker; readonly retention: RetentionWorker },
  onFailure: (command: MaintenanceCommand) => void = () => undefined,
): MaintenanceSchedulerHandle {
  const timers: NodeJS.Timeout[] = [];
  for (const command of Object.keys(MAINTENANCE_SCHEDULE) as MaintenanceCommand[]) {
    const timer = setInterval(() => {
      const work =
        command === 'deletions'
          ? workers.deletion.runOnce().then(() => undefined)
          : workers.retention.run(command);
      void work.catch(() => onFailure(command));
    }, MAINTENANCE_SCHEDULE[command].everyMs);
    timer.unref();
    timers.push(timer);
  }
  return { stop: () => timers.forEach((timer) => clearInterval(timer)) };
}
