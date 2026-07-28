import { Expo } from 'expo-server-sdk';

import { assertPrivacySafePushMessage, toPrivacySafeProviderData } from './payload-policy';
import type {
  PushDeliveryResult,
  PushMessage,
  PushReceiptResult,
  ReceiptAwareNotificationProvider,
} from './types';

export type ExpoPushClient = Pick<
  Expo,
  'sendPushNotificationsAsync' | 'getPushNotificationReceiptsAsync'
>;

export interface ExpoDevelopmentProviderOptions {
  readonly accessToken?: string;
  readonly client?: ExpoPushClient;
}

function classifyExpoError(errorCode: string | undefined): {
  readonly status: 'failed' | 'discarded';
  readonly retryable: boolean;
} {
  switch (errorCode) {
    case 'DeviceNotRegistered':
    case 'MessageTooBig':
      return { status: 'discarded', retryable: false };
    case 'MessageRateExceeded':
      return { status: 'failed', retryable: true };
    case 'InvalidCredentials':
      return { status: 'failed', retryable: false };
    default:
      return { status: 'failed', retryable: true };
  }
}

export function isExpoPushToken(token: string): boolean {
  return Expo.isExpoPushToken(token);
}

export class ExpoNotificationProvider implements ReceiptAwareNotificationProvider {
  private readonly client: ExpoPushClient;

  constructor(options: ExpoDevelopmentProviderOptions = {}) {
    const expoOptions =
      options.accessToken === undefined ? {} : { accessToken: options.accessToken };
    this.client = options.client ?? new Expo(expoOptions);
  }

  async send(message: PushMessage): Promise<PushDeliveryResult> {
    assertPrivacySafePushMessage(message);
    if (!isExpoPushToken(message.destination.token)) {
      return {
        status: 'discarded',
        providerMessageId: null,
        providerErrorCode: 'DeviceNotRegistered',
        retryable: false,
      };
    }
    if (message.expiresAt.getTime() <= Date.now()) {
      return {
        status: 'discarded',
        providerMessageId: null,
        providerErrorCode: 'Expired',
        retryable: false,
      };
    }

    try {
      const tickets = await this.client.sendPushNotificationsAsync([
        {
          to: message.destination.token,
          title: message.title,
          body: message.body,
          data: { ...toPrivacySafeProviderData(message.payload) },
          expiration: Math.floor(message.expiresAt.getTime() / 1_000),
        },
      ]);
      const ticket = tickets[0];
      if (ticket === undefined) {
        return {
          status: 'failed',
          providerMessageId: null,
          providerErrorCode: 'MissingTicket',
          retryable: true,
        };
      }
      if (ticket.status === 'ok') {
        return {
          status: 'sent',
          providerMessageId: ticket.id,
          providerErrorCode: null,
          retryable: false,
        };
      }
      const errorCode = ticket.details?.error;
      const classification = classifyExpoError(errorCode);
      return {
        status: classification.status,
        providerMessageId: null,
        providerErrorCode: errorCode ?? 'ExpoRejected',
        retryable: classification.retryable,
      };
    } catch {
      return {
        status: 'failed',
        providerMessageId: null,
        providerErrorCode: 'TransportError',
        retryable: true,
      };
    }
  }

  async getReceipts(
    providerMessageIds: readonly string[],
  ): Promise<ReadonlyMap<string, PushReceiptResult>> {
    if (providerMessageIds.length === 0) {
      return new Map();
    }
    let receipts: Awaited<ReturnType<ExpoPushClient['getPushNotificationReceiptsAsync']>>;
    try {
      receipts = await this.client.getPushNotificationReceiptsAsync([...providerMessageIds]);
    } catch {
      return new Map();
    }

    const results = new Map<string, PushReceiptResult>();
    for (const providerMessageId of providerMessageIds) {
      const receipt = receipts[providerMessageId];
      if (receipt === undefined) {
        continue;
      } else if (receipt.status === 'ok') {
        results.set(providerMessageId, {
          status: 'delivered',
          providerErrorCode: null,
          retryable: false,
        });
      } else {
        const errorCode = receipt.details?.error;
        const classification = classifyExpoError(errorCode);
        results.set(providerMessageId, {
          status: classification.status,
          providerErrorCode: errorCode ?? 'ExpoReceiptError',
          retryable: classification.retryable,
        });
      }
    }
    return results;
  }
}

export function createExpoNotificationProvider(
  options: ExpoDevelopmentProviderOptions = {},
): ExpoNotificationProvider {
  return new ExpoNotificationProvider(options);
}

/** @deprecated Use ExpoNotificationProvider. */
export class ExpoDevelopmentNotificationProvider extends ExpoNotificationProvider {}

export function isInvalidPushTokenError(errorCode: string | null): boolean {
  return errorCode === 'DeviceNotRegistered';
}
