import { RETENTION, type MaintenanceCommand } from '@zombio/contracts';

import type { Clock } from '../modules/auth/tokens';

export interface DeletionWorkerStore {
  processDeletionBatch(now: Date, limit?: number): Promise<number>;
  replayCompletedDeletions(now: Date, limit?: number): Promise<number>;
}

export interface RetentionWorkerStore {
  runMaintenance(
    command: MaintenanceCommand,
    now: Date,
  ): Promise<{
    readonly affectedCounts: Readonly<Record<string, number>>;
    readonly command: MaintenanceCommand;
  }>;
}

export class DeletionWorker {
  constructor(
    private readonly store: DeletionWorkerStore,
    private readonly clock: Clock,
    private readonly batchSize = 25,
  ) {}

  runOnce(): Promise<number> {
    return this.store.processDeletionBatch(this.clock.now(), this.batchSize);
  }

  replayCompleted(limit = 100): Promise<number> {
    return this.store.replayCompletedDeletions(this.clock.now(), limit);
  }
}

export const RETENTION_COMMAND_ORDER = [
  'sessions',
  'idempotency-records',
  'notifications',
  'round-records',
  'abuse-reports',
  'security-audits',
  'deletion-receipts',
] as const satisfies readonly MaintenanceCommand[];

export class RetentionWorker {
  constructor(
    private readonly store: RetentionWorkerStore,
    private readonly clock: Clock,
  ) {}

  run(command: Exclude<MaintenanceCommand, 'deletions'>) {
    return this.store.runMaintenance(command, this.clock.now());
  }

  async runAll(): Promise<void> {
    for (const command of RETENTION_COMMAND_ORDER) await this.run(command);
  }
}

export class RestoreReplayWorker {
  constructor(
    private readonly deletion: DeletionWorker,
    private readonly retention: RetentionWorker,
  ) {}

  async runAfterRestore(): Promise<{ readonly deletionReplays: number }> {
    const deletionReplays = await this.deletion.replayCompleted();
    await this.retention.runAll();
    return { deletionReplays };
  }
}

export const SECURITY_AUDIT_RETENTION_MS = RETENTION.securityAuditMs;

export function createDeletionWorker(
  store: DeletionWorkerStore,
  clock: Clock,
  batchSize?: number,
): DeletionWorker {
  return new DeletionWorker(store, clock, batchSize);
}

export function createRetentionWorker(store: RetentionWorkerStore, clock: Clock): RetentionWorker {
  return new RetentionWorker(store, clock);
}

export function createRestoreReplayWorker(
  deletion: DeletionWorker,
  retention: RetentionWorker,
): RestoreReplayWorker {
  return new RestoreReplayWorker(deletion, retention);
}
