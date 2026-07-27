import type { Platform } from '@zombio/contracts';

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

export class DeviceTokenService {
  constructor(
    private readonly repository: DeviceTokenRepository,
    private readonly protector: PushTokenProtector,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async register(input: RegisterPushTokenInput): Promise<void> {
    if (input.pushToken.length < 16 || input.pushToken.length > 4_096) {
      throw new RangeError('Push token must contain between 16 and 4096 characters');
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
