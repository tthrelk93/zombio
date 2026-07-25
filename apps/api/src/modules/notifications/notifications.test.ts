import { describe, expect, it, vi } from 'vitest';

import { InMemoryNotificationProvider } from '@zombio/notifications';

import {
  AesGcmPushTokenProtector,
  DeviceTokenService,
  InactiveDeviceSessionError,
  NotificationWorker,
  type ClaimedOutboxNotification,
  type DeviceTokenRepository,
  type NotificationWorkerRepository,
  type PendingReceipt,
} from './index';

const now = new Date('2035-01-01T00:00:00.000Z');
const deviceId = '00000001-0000-4000-8000-000000000004';

function payload() {
  return {
    version: 1,
    notificationId: '00000001-0000-4000-8000-000000000001',
    roundId: '00000001-0000-4000-8000-000000000002',
    type: 'round.started',
  } as const;
}

function createWorkerRepository(
  claim: ClaimedOutboxNotification,
): NotificationWorkerRepository & {
  attempts: Array<Parameters<NotificationWorkerRepository['recordAttempt']>[0]>;
  retries: Date[];
  removed: string[];
  pending: PendingReceipt[];
} {
  const attempts: Array<Parameters<NotificationWorkerRepository['recordAttempt']>[0]> = [];
  const retries: Date[] = [];
  const removed: string[] = [];
  const pending: PendingReceipt[] = [];
  return {
    attempts,
    retries,
    removed,
    pending,
    discardExpired: async () => 0,
    claimReady: async () => [claim],
    recordAttempt: async (input) => {
      attempts.push(input);
    },
    reschedule: async (_outboxId, retryAt) => {
      retries.push(retryAt);
    },
    listPendingReceipts: async () => pending,
    settleReceipt: async () => true,
    removeDeviceTokenById: async (id) => {
      removed.push(id);
      return true;
    },
  };
}

describe('notification worker', () => {
  it('records accepted tickets as pending for receipt processing', async () => {
    const protector = new AesGcmPushTokenProtector(new Uint8Array(32).fill(7));
    const protectedToken = protector.protect('ExponentPushToken[worker-token]');
    const repository = createWorkerRepository({
      outboxId: '00000001-0000-4000-8000-000000000005',
      deviceId,
      platform: 'ios',
      tokenCiphertext: protectedToken.ciphertext,
      payload: payload(),
      expiresAt: new Date('2035-01-01T00:05:00.000Z'),
      attemptCount: 1,
    });
    const provider = new InMemoryNotificationProvider();
    const worker = new NotificationWorker(repository, provider, protector, () => now);

    await expect(worker.runOnce()).resolves.toMatchObject({ claimed: 1, accepted: 1 });
    expect(repository.attempts).toEqual([
      expect.objectContaining({ status: 'pending', providerMessageId: 'memory-1' }),
    ]);
  });

  it('reschedules retryable failures with exponential delay', async () => {
    const protector = new AesGcmPushTokenProtector(new Uint8Array(32).fill(8));
    const protectedToken = protector.protect('ExponentPushToken[retry-token]');
    const repository = createWorkerRepository({
      outboxId: '00000001-0000-4000-8000-000000000006',
      deviceId,
      platform: 'android',
      tokenCiphertext: protectedToken.ciphertext,
      payload: payload(),
      expiresAt: new Date('2035-01-01T00:05:00.000Z'),
      attemptCount: 2,
    });
    const provider = new InMemoryNotificationProvider();
    provider.scriptDelivery({
      status: 'failed',
      providerMessageId: null,
      providerErrorCode: 'MessageRateExceeded',
      retryable: true,
    });
    const worker = new NotificationWorker(repository, provider, protector, () => now);

    await expect(worker.runOnce()).resolves.toMatchObject({ retried: 1 });
    expect(repository.retries).toEqual([new Date('2035-01-01T00:00:02.000Z')]);
  });

  it('removes a device after an invalid-token receipt', async () => {
    const protector = new AesGcmPushTokenProtector(new Uint8Array(32).fill(9));
    const protectedToken = protector.protect('ExponentPushToken[receipt-token]');
    const repository = createWorkerRepository({
      outboxId: '00000001-0000-4000-8000-000000000007',
      deviceId,
      platform: 'ios',
      tokenCiphertext: protectedToken.ciphertext,
      payload: payload(),
      expiresAt: new Date('2035-01-01T00:05:00.000Z'),
      attemptCount: 1,
    });
    repository.pending.push({
      outboxId: '00000001-0000-4000-8000-000000000007',
      deviceId,
      providerMessageId: 'memory-invalid',
      attemptCount: 1,
    });
    const provider = new InMemoryNotificationProvider();
    provider.setReceipt('memory-invalid', {
      status: 'discarded',
      providerErrorCode: 'DeviceNotRegistered',
      retryable: false,
    });
    const worker = new NotificationWorker(repository, provider, protector, () => now);

    await expect(worker.processReceipts()).resolves.toBe(1);
    expect(repository.removed).toEqual([deviceId]);
  });
});

describe('device token lifecycle', () => {
  it('encrypts tokens and removes them on logout and account deletion', async () => {
    const protector = new AesGcmPushTokenProtector(new Uint8Array(32).fill(3));
    const registerDeviceToken = vi.fn();
    const removeDeviceToken = vi.fn().mockResolvedValue(true);
    const removeAccountTokens = vi.fn().mockResolvedValue(2);
    const repository: DeviceTokenRepository = {
      hasActiveDeviceSession: async () => true,
      registerDeviceToken,
      removeDeviceToken,
      removeAccountTokens,
      purgeTokensWithoutActiveSessions: async () => 0,
    };
    const service = new DeviceTokenService(repository, protector, () => now);
    const pushToken = 'ExponentPushToken[lifecycle-token]';

    await service.register({
      accountId: '00000001-0000-4000-8000-000000000010',
      deviceId,
      platform: 'ios',
      pushToken,
      appVersion: '1.0.0',
      locale: 'en-US',
      timeZone: 'America/Los_Angeles',
    });
    const stored = registerDeviceToken.mock.calls[0]?.[0];
    expect(stored.tokenCiphertext).not.toContain(pushToken);
    expect(stored.tokenHash).toHaveLength(32);
    expect(protector.unprotect(stored.tokenCiphertext)).toBe(pushToken);
    await expect(
      service.removeForLogout('00000001-0000-4000-8000-000000000010', deviceId),
    ).resolves.toBe(true);
    await expect(
      service.removeForAccountDeletion('00000001-0000-4000-8000-000000000010'),
    ).resolves.toBe(2);
  });

  it('rejects registration without an active device session', async () => {
    const protector = new AesGcmPushTokenProtector(new Uint8Array(32).fill(4));
    const repository: DeviceTokenRepository = {
      hasActiveDeviceSession: async () => false,
      registerDeviceToken: vi.fn(),
      removeDeviceToken: async () => false,
      removeAccountTokens: async () => 0,
      purgeTokensWithoutActiveSessions: async () => 0,
    };
    const service = new DeviceTokenService(repository, protector, () => now);
    await expect(
      service.register({
        accountId: '00000001-0000-4000-8000-000000000010',
        deviceId,
        platform: 'ios',
        pushToken: 'ExponentPushToken[inactive-token]',
        appVersion: '1.0.0',
        locale: 'en-US',
        timeZone: 'America/Los_Angeles',
      }),
    ).rejects.toBeInstanceOf(InactiveDeviceSessionError);
  });
});
