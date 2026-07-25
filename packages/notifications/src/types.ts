import type { Platform, PushPayload } from '@zombio/contracts';

export interface PushDestination {
  readonly deviceId: string;
  readonly platform: Platform;
  readonly token: string;
}

export interface PushMessage {
  readonly destination: PushDestination;
  readonly payload: PushPayload;
  readonly title: string;
  readonly body: string;
  readonly expiresAt: Date;
}

export interface PushDeliveryResult {
  readonly status: 'sent' | 'failed' | 'discarded';
  readonly providerMessageId: string | null;
  readonly providerErrorCode: string | null;
  readonly retryable: boolean;
}

export interface PushReceiptResult {
  readonly status: 'delivered' | 'failed' | 'discarded';
  readonly providerErrorCode: string | null;
  readonly retryable: boolean;
}

export interface NotificationProvider {
  send(message: PushMessage): Promise<PushDeliveryResult>;
}

export interface ReceiptAwareNotificationProvider extends NotificationProvider {
  getReceipts(providerMessageIds: readonly string[]): Promise<ReadonlyMap<string, PushReceiptResult>>;
}

export interface NotificationQueue {
  enqueue(message: PushMessage): Promise<string>;
}

export type PrivacySafeProviderData = Readonly<
  {
    version: 1;
    type: PushPayload['type'];
    notificationId: string;
    roundId: string;
  } & Partial<{ infectionAttemptId: string }>
>;
