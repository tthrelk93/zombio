import { ExpoPushTokenSchema, type Platform } from '@zombio/contracts';

import type { PushTokenProtector } from './token-protector';

export interface DeviceTokenRepository {
  hasActiveDeviceSession(accountId: string, deviceId: string, now: Date): Promise<boolean>;
  registerDeviceToken(input: {
    readonly accountId: string;
    readonly deviceId: string;
    readonly platform: Platform;
    readonly tokenCiphertext: Uint8Array;
    readonly tokenHash: Uint8Array;
    readonly appVersion: string;
    readonly locale: string;
    readonly timeZone: string;
    readonly now: Date;
  }): Promise<void>;
  removeDeviceToken(accountId: string, deviceId: string): Promise<boolean>;
  removeAccountTokens(accountId: string): Promise<number>;
  purgeTokensWithoutActiveSessions(now: Date): Promise<number>;
}

export interface RegisterPushTokenInput {
  readonly accountId: string;
  readonly deviceId: string;
  readonly platform: Platform;
  readonly pushToken: string;
  readonly appVersion: string;
  readonly locale: string;
  readonly timeZone: string;
}

export class InactiveDeviceSessionError extends Error {
  constructor() {
    super('Push tokens can only be retained for active device sessions');
    this.name = 'InactiveDeviceSessionError';
  }
}

export class InvalidExpoPushTokenError extends TypeError {
  constructor() {
    super('Only Expo push tokens can be registered');
    this.name = 'InvalidExpoPushTokenError';
  }
}

export class DeviceTokenService {
  constructor(
    private readonly repository: DeviceTokenRepository,
    private readonly protector: PushTokenProtector,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async register(input: RegisterPushTokenInput): Promise<{
    readonly deviceId: string;
    readonly platform: Platform;
    readonly registeredAt: string;
  }> {
    if (!ExpoPushTokenSchema.safeParse(input.pushToken).success) {
      throw new InvalidExpoPushTokenError();
    }
    const now = this.now();
    if (!(await this.repository.hasActiveDeviceSession(input.accountId, input.deviceId, now))) {
      throw new InactiveDeviceSessionError();
    }
    const protectedToken = this.protector.protect(input.pushToken);
    await this.repository.registerDeviceToken({
      accountId: input.accountId,
      deviceId: input.deviceId,
      platform: input.platform,
      tokenCiphertext: protectedToken.ciphertext,
      tokenHash: protectedToken.hash,
      appVersion: input.appVersion,
      locale: input.locale,
      timeZone: input.timeZone,
      now,
    });
    return { deviceId: input.deviceId, platform: input.platform, registeredAt: now.toISOString() };
  }

  async removeForLogout(accountId: string, deviceId: string): Promise<boolean> {
    return this.repository.removeDeviceToken(accountId, deviceId);
  }

  async removeForAccountDeletion(accountId: string): Promise<number> {
    return this.repository.removeAccountTokens(accountId);
  }

  async purgeInactiveSessions(): Promise<number> {
    return this.repository.purgeTokensWithoutActiveSessions(this.now());
  }
}
