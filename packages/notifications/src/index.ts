import type { AccountId, DeviceId, PushPayload } from '@zombio/contracts';

export interface NotificationDestination {
  accountId: AccountId;
  deviceId?: DeviceId;
}

export interface NotificationReceipt {
  notificationId: string;
  status: 'accepted' | 'discarded';
}

export interface NotificationProvider {
  send(
    destination: NotificationDestination,
    payload: PushPayload,
  ): Promise<NotificationReceipt>;
}

export interface NotificationOutbox {
  enqueue(
    destination: NotificationDestination,
    payload: PushPayload,
  ): Promise<NotificationReceipt>;
}
