import type { Platform } from '@zombio/contracts';
import {
  DEFAULT_RETRY_POLICY,
  FixedWindowThrottle,
  createPushMessage,
  isInvalidPushTokenError,
  retryDelayMs,
  type NotificationProvider,
  type ReceiptAwareNotificationProvider,
  type RetryPolicy,
} from '@zombio/notifications';

import type { PushTokenProtector } from './token-protector';

export interface ClaimedOutboxNotification {
  readonly outboxId: string;
  readonly deviceId: string;
  readonly platform: Platform;
  readonly tokenCiphertext: Uint8Array;
  readonly payload: unknown;
  readonly expiresAt: Date;
  readonly attemptCount: number;
}

export interface PendingReceipt {
  readonly outboxId: string;
  readonly deviceId: string;
  readonly providerMessageId: string;
  readonly attemptCount: number;
}

export interface NotificationWorkerRepository {
  discardExpired(now: Date): Promise<number>;
  claimReady(input: {
    readonly now: Date;
    readonly staleBefore: Date;
    readonly limit: number;
  }): Promise<readonly ClaimedOutboxNotification[]>;
  recordAttempt(input: {
    readonly outboxId: string;
    readonly status: 'pending' | 'sent' | 'failed' | 'discarded';
    readonly providerMessageId: string | null;
    readonly providerErrorCode: string | null;
    readonly attemptedAt: Date;
  }): Promise<void>;
  reschedule(outboxId: string, availableAt: Date): Promise<void>;
  listPendingReceipts(limit: number): Promise<readonly PendingReceipt[]>;
  settleReceipt(input: {
    readonly outboxId: string;
    readonly providerMessageId: string;
    readonly status: 'sent' | 'failed' | 'discarded';
    readonly providerErrorCode: string | null;
    readonly retryAt: Date | null;
  }): Promise<boolean>;
  removeDeviceTokenById(deviceId: string): Promise<boolean>;
}

export interface NotificationWorkerOptions {
  readonly batchSize: number;
  readonly receiptBatchSize: number;
  readonly lockTimeoutMs: number;
  readonly sendsPerSecond: number;
  readonly retryPolicy: RetryPolicy;
}

export interface NotificationWorkerResult {
  readonly claimed: number;
  readonly accepted: number;
  readonly retried: number;
  readonly discarded: number;
  readonly expired: number;
}

export const DEFAULT_NOTIFICATION_WORKER_OPTIONS: NotificationWorkerOptions = Object.freeze({
  batchSize: 100,
  receiptBatchSize: 300,
  lockTimeoutMs: 2 * 60_000,
  sendsPerSecond: 100,
  retryPolicy: DEFAULT_RETRY_POLICY,
});

function isReceiptAware(
  provider: NotificationProvider,
): provider is ReceiptAwareNotificationProvider {
  return 'getReceipts' in provider && typeof provider.getReceipts === 'function';
}

function validateOptions(options: NotificationWorkerOptions): void {
  for (const [name, value] of Object.entries({
    batchSize: options.batchSize,
    receiptBatchSize: options.receiptBatchSize,
    lockTimeoutMs: options.lockTimeoutMs,
    sendsPerSecond: options.sendsPerSecond,
  })) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`${name} must be a positive integer`);
    }
  }
}

export class NotificationWorker {
  private readonly options: NotificationWorkerOptions;
  private readonly throttle: FixedWindowThrottle;

  constructor(
    private readonly repository: NotificationWorkerRepository,
    private readonly provider: NotificationProvider,
    private readonly tokenProtector: PushTokenProtector,
    private readonly now: () => Date = () => new Date(),
    options: Partial<NotificationWorkerOptions> = {},
  ) {
    this.options = {
      ...DEFAULT_NOTIFICATION_WORKER_OPTIONS,
      ...options,
      retryPolicy: options.retryPolicy ?? DEFAULT_NOTIFICATION_WORKER_OPTIONS.retryPolicy,
    };
    validateOptions(this.options);
    this.throttle = new FixedWindowThrottle(this.options.sendsPerSecond);
  }

  async runOnce(): Promise<NotificationWorkerResult> {
    const now = this.now();
    const expired = await this.repository.discardExpired(now);
    await this.processReceipts();
    const capacity = this.throttle.take(this.options.batchSize, now);
    if (capacity === 0) {
      return { claimed: 0, accepted: 0, retried: 0, discarded: 0, expired };
    }
    const claimed = await this.repository.claimReady({
      now,
      staleBefore: new Date(now.getTime() - this.options.lockTimeoutMs),
      limit: capacity,
    });

    let accepted = 0;
    let retried = 0;
    let discarded = 0;
    for (const notification of claimed) {
      let token: string;
      try {
        token = this.tokenProtector.unprotect(notification.tokenCiphertext);
      } catch {
        await this.repository.recordAttempt({
          outboxId: notification.outboxId,
          status: 'discarded',
          providerMessageId: null,
          providerErrorCode: 'TokenDecryptionFailed',
          attemptedAt: now,
        });
        await this.repository.removeDeviceTokenById(notification.deviceId);
        discarded += 1;
        continue;
      }

      let message;
      try {
        message = createPushMessage({
          destination: {
            deviceId: notification.deviceId,
            platform: notification.platform,
            token,
          },
          payload: notification.payload,
          expiresAt: notification.expiresAt,
        });
      } catch {
        await this.repository.recordAttempt({
          outboxId: notification.outboxId,
          status: 'discarded',
          providerMessageId: null,
          providerErrorCode: 'PayloadPolicyRejected',
          attemptedAt: now,
        });
        discarded += 1;
        continue;
      }

      let delivery;
      try {
        delivery = await this.provider.send(message);
      } catch {
        delivery = {
          status: 'failed' as const,
          providerMessageId: null,
          providerErrorCode: 'ProviderTransportError',
          retryable: true,
        };
      }

      if (delivery.status === 'sent' && delivery.providerMessageId !== null) {
        await this.repository.recordAttempt({
          outboxId: notification.outboxId,
          status: 'pending',
          providerMessageId: delivery.providerMessageId,
          providerErrorCode: null,
          attemptedAt: now,
        });
        accepted += 1;
        continue;
      }

      const retryable =
        (delivery.retryable ||
          (delivery.status === 'sent' && delivery.providerMessageId === null)) &&
        notification.attemptCount < this.options.retryPolicy.maximumAttempts;
      await this.repository.recordAttempt({
        outboxId: notification.outboxId,
        status: retryable ? 'failed' : 'discarded',
        providerMessageId: delivery.providerMessageId,
        providerErrorCode:
          delivery.providerErrorCode ??
          (delivery.status === 'sent' ? 'MissingProviderMessageId' : 'ProviderRejected'),
        attemptedAt: now,
      });
      if (isInvalidPushTokenError(delivery.providerErrorCode)) {
        await this.repository.removeDeviceTokenById(notification.deviceId);
        discarded += 1;
      } else if (retryable) {
        const retryAt = new Date(
          now.getTime() + retryDelayMs(notification.attemptCount, this.options.retryPolicy),
        );
        await this.repository.reschedule(notification.outboxId, retryAt);
        retried += 1;
      } else {
        discarded += 1;
      }
    }

    return { claimed: claimed.length, accepted, retried, discarded, expired };
  }

  async processReceipts(): Promise<number> {
    if (!isReceiptAware(this.provider)) {
      return 0;
    }
    const pending = await this.repository.listPendingReceipts(this.options.receiptBatchSize);
    if (pending.length === 0) {
      return 0;
    }
    const receipts = await this.provider.getReceipts(
      pending.map((delivery) => delivery.providerMessageId),
    );
    const now = this.now();
    let settled = 0;
    for (const delivery of pending) {
      const receipt = receipts.get(delivery.providerMessageId);
      if (receipt === undefined) {
        continue;
      }
      const canRetry =
        receipt.retryable && delivery.attemptCount < this.options.retryPolicy.maximumAttempts;
      const retryAt = canRetry
        ? new Date(now.getTime() + retryDelayMs(delivery.attemptCount, this.options.retryPolicy))
        : null;
      const changed = await this.repository.settleReceipt({
        outboxId: delivery.outboxId,
        providerMessageId: delivery.providerMessageId,
        status: receipt.status === 'delivered' ? 'sent' : canRetry ? 'failed' : 'discarded',
        providerErrorCode: receipt.providerErrorCode,
        retryAt,
      });
      if (!changed) {
        continue;
      }
      settled += 1;
      if (isInvalidPushTokenError(receipt.providerErrorCode)) {
        await this.repository.removeDeviceTokenById(delivery.deviceId);
      }
    }
    return settled;
  }
}

export function createNotificationWorker(
  repository: NotificationWorkerRepository,
  provider: NotificationProvider,
  tokenProtector: PushTokenProtector,
  now: () => Date = () => new Date(),
  options: Partial<NotificationWorkerOptions> = {},
): NotificationWorker {
  return new NotificationWorker(repository, provider, tokenProtector, now, options);
}
