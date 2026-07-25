import { assertPrivacySafePushMessage } from './payload-policy';
import type {
  PushDeliveryResult,
  PushMessage,
  PushReceiptResult,
  ReceiptAwareNotificationProvider,
} from './types';

export class InMemoryNotificationProvider implements ReceiptAwareNotificationProvider {
  private readonly recordedMessages: PushMessage[] = [];
  private readonly scriptedDeliveries: PushDeliveryResult[] = [];
  private readonly receipts = new Map<string, PushReceiptResult>();
  private nextMessageId = 1;

  get messages(): readonly PushMessage[] {
    return [...this.recordedMessages];
  }

  scriptDelivery(result: PushDeliveryResult): void {
    this.scriptedDeliveries.push(result);
  }

  setReceipt(providerMessageId: string, result: PushReceiptResult): void {
    this.receipts.set(providerMessageId, result);
  }

  async send(message: PushMessage): Promise<PushDeliveryResult> {
    assertPrivacySafePushMessage(message);
    this.recordedMessages.push(message);
    const scripted = this.scriptedDeliveries.shift();
    if (scripted !== undefined) {
      return scripted;
    }
    const providerMessageId = `memory-${this.nextMessageId}`;
    this.nextMessageId += 1;
    this.receipts.set(providerMessageId, {
      status: 'delivered',
      providerErrorCode: null,
      retryable: false,
    });
    return {
      status: 'sent',
      providerMessageId,
      providerErrorCode: null,
      retryable: false,
    };
  }

  async getReceipts(
    providerMessageIds: readonly string[],
  ): Promise<ReadonlyMap<string, PushReceiptResult>> {
    const found = new Map<string, PushReceiptResult>();
    for (const providerMessageId of providerMessageIds) {
      const receipt = this.receipts.get(providerMessageId);
      if (receipt !== undefined) {
        found.set(providerMessageId, receipt);
      }
    }
    return found;
  }
}
