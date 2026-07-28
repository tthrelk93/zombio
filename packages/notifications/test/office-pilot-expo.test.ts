import { describe, expect, it, vi } from 'vitest';

import { ExpoNotificationProvider, createPushMessage, type ExpoPushClient } from '../src';

const message = () =>
  createPushMessage({
    destination: {
      deviceId: '10000000-0000-4000-8000-000000000001',
      platform: 'ios',
      token: 'ExponentPushToken[office-pilot-device]',
    },
    payload: {
      version: 1,
      notificationId: '20000000-0000-4000-8000-000000000001',
      roundId: '30000000-0000-4000-8000-000000000001',
      type: 'round.final_stand_started',
      finalStandStartedAt: '2035-01-01T00:00:00.000Z',
      finalStandEndsAt: '2035-01-01T00:30:00.000Z',
      safetyEndsAt: '2035-01-01T08:00:00.000Z',
    },
    expiresAt: new Date('2035-01-01T00:35:00.000Z'),
  });

describe('office pilot Expo delivery', () => {
  it('processes Expo tickets and invalid-token receipts with opaque provider data', async () => {
    const client = {
      sendPushNotificationsAsync: vi
        .fn()
        .mockResolvedValue([{ status: 'ok', id: 'expo-ticket-1' }]),
      getPushNotificationReceiptsAsync: vi.fn().mockResolvedValue({
        'expo-ticket-1': {
          status: 'error',
          details: { error: 'DeviceNotRegistered' },
        },
      }),
    } as unknown as ExpoPushClient;
    const provider = new ExpoNotificationProvider({ client });

    await expect(provider.send(message())).resolves.toMatchObject({
      status: 'sent',
      providerMessageId: 'expo-ticket-1',
    });
    expect(client.sendPushNotificationsAsync).toHaveBeenCalledWith([
      expect.objectContaining({
        data: {
          notificationId: '20000000-0000-4000-8000-000000000001',
          roundId: '30000000-0000-4000-8000-000000000001',
        },
      }),
    ]);
    const receipts = await provider.getReceipts(['expo-ticket-1']);
    expect(receipts.get('expo-ticket-1')).toEqual({
      status: 'discarded',
      providerErrorCode: 'DeviceNotRegistered',
      retryable: false,
    });
  });

  it('rejects non-Expo destinations before contacting the provider', async () => {
    const client = {
      sendPushNotificationsAsync: vi.fn(),
      getPushNotificationReceiptsAsync: vi.fn(),
    } as unknown as ExpoPushClient;
    const provider = new ExpoNotificationProvider({ client });
    const invalid = {
      ...message(),
      destination: { ...message().destination, token: 'native-apns-token' },
    };
    await expect(provider.send(invalid)).resolves.toMatchObject({
      status: 'discarded',
      providerErrorCode: 'DeviceNotRegistered',
    });
    expect(client.sendPushNotificationsAsync).not.toHaveBeenCalled();
  });
});
