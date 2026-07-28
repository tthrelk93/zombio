import { describe, expect, it, vi } from 'vitest';

import {
  ExpoDevelopmentNotificationProvider,
  FixedWindowThrottle,
  GENERIC_PUSH_BODY,
  GENERIC_PUSH_TITLE,
  InMemoryNotificationProvider,
  PushPayloadPolicyError,
  createPushMessage,
  parsePrivacySafePushPayload,
  retryDelayMs,
  toPrivacySafeProviderData,
  type ExpoPushClient,
} from '../src';

const notificationId = '00000001-0000-4000-8000-000000000001';
const roundId = '00000001-0000-4000-8000-000000000002';
const infectionAttemptId = '00000001-0000-4000-8000-000000000003';

function infectionPayload(): unknown {
  return {
    version: 1,
    notificationId,
    roundId,
    type: 'infection.started',
    infectionAttemptId,
    reversalDeadline: '2035-01-01T00:01:00.000Z',
  };
}

function message() {
  return createPushMessage({
    destination: {
      deviceId: '00000001-0000-4000-8000-000000000004',
      platform: 'ios',
      token: 'ExponentPushToken[development-token]',
    },
    payload: infectionPayload(),
    expiresAt: new Date('2035-01-01T00:05:00.000Z'),
  });
}

describe('push payload privacy policy', () => {
  it('projects provider data down to opaque identifiers', () => {
    const parsed = parsePrivacySafePushPayload(infectionPayload());
    expect(toPrivacySafeProviderData(parsed)).toEqual({
      notificationId,
      roundId,
      infectionAttemptId,
    });
    expect(toPrivacySafeProviderData(parsed)).not.toHaveProperty('reversalDeadline');
    expect(toPrivacySafeProviderData(parsed)).not.toHaveProperty('type');
  });

  it.each([
    ['coordinates', { latitude: 37.7, longitude: -122.4 }],
    ['nearby player', { nearbyPlayerId: '00000001-0000-4000-8000-000000000099' }],
    ['distance', { distanceMeters: 4 }],
  ])('rejects %s facts before contract parsing', (_name, extra) => {
    expect(() => parsePrivacySafePushPayload({ ...infectionPayload(), ...extra })).toThrow(
      PushPayloadPolicyError,
    );
  });

  it('rejects unknown fields even when they do not match a forbidden-key pattern', () => {
    expect(() =>
      parsePrivacySafePushPayload({ ...infectionPayload(), internalDebugValue: 'secret' }),
    ).toThrow('outside the shared contract');
  });

  it('owns fixed generic notification copy', () => {
    expect(message()).toMatchObject({ title: GENERIC_PUSH_TITLE, body: GENERIC_PUSH_BODY });
  });
});

describe('notification providers', () => {
  it('records privacy-checked sends with deterministic receipts in memory', async () => {
    const provider = new InMemoryNotificationProvider();
    const ticket = await provider.send(message());
    expect(ticket).toMatchObject({ status: 'sent', providerMessageId: 'memory-1' });
    const receipts = await provider.getReceipts(['memory-1']);
    expect(receipts.get('memory-1')).toMatchObject({ status: 'delivered' });
    expect(provider.messages).toHaveLength(1);
  });

  it('sends only generic copy and opaque IDs through the Expo development adapter', async () => {
    const sendPushNotificationsAsync = vi
      .fn()
      .mockResolvedValue([{ status: 'ok', id: 'ticket-1' }]);
    const getPushNotificationReceiptsAsync = vi
      .fn()
      .mockResolvedValue({ 'ticket-1': { status: 'ok' } });
    const client = {
      sendPushNotificationsAsync,
      getPushNotificationReceiptsAsync,
    } as unknown as ExpoPushClient;
    const provider = new ExpoDevelopmentNotificationProvider({ client });

    await expect(provider.send(message())).resolves.toMatchObject({
      status: 'sent',
      providerMessageId: 'ticket-1',
    });
    const sent = sendPushNotificationsAsync.mock.calls[0]?.[0][0];
    expect(sent).toMatchObject({
      title: GENERIC_PUSH_TITLE,
      body: GENERIC_PUSH_BODY,
      data: { notificationId, roundId, infectionAttemptId },
    });
    expect(sent?.data).not.toHaveProperty('reversalDeadline');
    const receipts = await provider.getReceipts(['ticket-1']);
    expect(receipts.get('ticket-1')).toMatchObject({ status: 'delivered' });
  });

  it('leaves missing Expo receipts pending for a later poll', async () => {
    const client = {
      sendPushNotificationsAsync: vi.fn(),
      getPushNotificationReceiptsAsync: vi.fn().mockResolvedValue({}),
    } as unknown as ExpoPushClient;
    const provider = new ExpoDevelopmentNotificationProvider({ client });
    const receipts = await provider.getReceipts(['not-ready']);
    expect(receipts.has('not-ready')).toBe(false);
  });

  it('classifies invalid Expo tokens as permanent discards', async () => {
    const client = {
      sendPushNotificationsAsync: vi.fn(),
      getPushNotificationReceiptsAsync: vi.fn(),
    } as unknown as ExpoPushClient;
    const provider = new ExpoDevelopmentNotificationProvider({ client });
    const invalid = { ...message(), destination: { ...message().destination, token: 'not-expo' } };
    await expect(provider.send(invalid)).resolves.toEqual({
      status: 'discarded',
      providerMessageId: null,
      providerErrorCode: 'DeviceNotRegistered',
      retryable: false,
    });
  });
});

describe('retry and throttling', () => {
  it('uses bounded exponential retry delays', () => {
    expect(retryDelayMs(1)).toBe(1_000);
    expect(retryDelayMs(4)).toBe(8_000);
    expect(retryDelayMs(20)).toBe(300_000);
  });

  it('limits each fixed window without sleeping', () => {
    const throttle = new FixedWindowThrottle(2);
    expect(throttle.take(5, new Date('2035-01-01T00:00:00.000Z'))).toBe(2);
    expect(throttle.take(1, new Date('2035-01-01T00:00:00.500Z'))).toBe(0);
    expect(throttle.take(1, new Date('2035-01-01T00:00:01.000Z'))).toBe(1);
  });
});
