import { createCipheriv, createHash, randomBytes } from 'node:crypto';

import type { AccountStatus, AdultEligibilityStatus, Platform } from '@zombio/contracts';

import { ApiModuleError } from '../auth/errors';
import type { PasswordHasher } from '../auth/password';
import type { Clock } from '../auth/tokens';
import type {
  AdultEligibilityProofInput,
  AdultEligibilityVerifier,
  IssuedAdultEligibilityProof,
} from './eligibility';

export type { AdultEligibilityVerifier, EligibilityDecision } from './eligibility';

export interface AccountView {
  readonly adultEligibility: AdultEligibilityStatus;
  readonly createdAt: string;
  readonly displayName: string;
  readonly email: string;
  readonly id: string;
  readonly status: AccountStatus;
}

export interface ConsentSubmission {
  readonly locationProcessingAcceptedAt: string;
  readonly privacyVersion: string;
  readonly termsVersion: string;
}

export interface LegalAcceptanceSubmission {
  readonly acceptedAt: string;
  readonly privacyVersion: string;
  readonly termsVersion: string;
}

export interface CreateAccountInput {
  readonly adultEligibilityToken: string;
  readonly displayName: string;
  readonly email: string;
  readonly legalAcceptance: LegalAcceptanceSubmission;
  readonly locationConsent: { readonly acceptedAt: string } | null;
  readonly password: string;
}

export interface CurrentConsentPolicy {
  readonly privacyVersion: string;
  readonly termsVersion: string;
}

export interface DeviceRegistrationInput {
  readonly appVersion: string;
  readonly deviceId: string;
  readonly locale: string;
  readonly platform: Platform;
  readonly pushToken: string;
  readonly timeZone: string;
}

export interface DeviceRegistrationView {
  readonly deviceId: string;
  readonly platform: Platform;
  readonly registeredAt: string;
}

export interface ProtectedPushToken {
  readonly ciphertext: Uint8Array;
  readonly hash: Uint8Array;
}

export interface PushTokenProtector {
  protect(token: string): ProtectedPushToken;
}

export class AesGcmPushTokenProtector implements PushTokenProtector {
  private readonly key: Uint8Array;

  constructor(key: Uint8Array) {
    if (key.byteLength !== 32) {
      throw new RangeError('Push-token encryption keys must contain exactly 32 bytes');
    }
    this.key = key.slice();
  }

  protect(token: string): ProtectedPushToken {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    const authenticationTag = cipher.getAuthTag();

    return {
      ciphertext: Buffer.concat([nonce, authenticationTag, ciphertext]),
      hash: createHash('sha256').update(token, 'utf8').digest(),
    };
  }
}

export type CreateAccountStoreResult =
  { readonly kind: 'created'; readonly account: AccountView } | { readonly kind: 'email-conflict' };

export type DeviceRegistrationStoreResult =
  | { readonly kind: 'registered'; readonly registration: DeviceRegistrationView }
  | { readonly kind: 'owned-by-another-account' };

export interface AccountStore {
  createOfficePilotAccount?(input: {
    readonly displayName: string;
    readonly eligibility: {
      readonly attestedAt: Date;
      readonly policyVersion: string;
    };
    readonly email: string;
    readonly legalAcceptance: LegalAcceptanceSubmission;
    readonly locationConsent: { readonly acceptedAt: string } | null;
    readonly now: Date;
    readonly passwordHash: string;
    readonly requestId: string;
  }): Promise<CreateAccountStoreResult>;
  createAccount(input: {
    readonly consent: ConsentSubmission;
    readonly displayName: string;
    readonly eligibility: {
      readonly attestedAt: Date;
      readonly policyVersion: string;
    };
    readonly email: string;
    readonly now: Date;
    readonly passwordHash: string;
    readonly requestId: string;
  }): Promise<CreateAccountStoreResult>;
  getAccount(accountId: string): Promise<AccountView | null>;
  updateDisplayName(accountId: string, displayName: string, now: Date): Promise<AccountView | null>;
  registerDevice(input: {
    readonly accountId: string;
    readonly appVersion: string;
    readonly ciphertext: Uint8Array;
    readonly deviceId: string;
    readonly hash: Uint8Array;
    readonly locale: string;
    readonly now: Date;
    readonly platform: Platform;
    readonly timeZone: string;
  }): Promise<DeviceRegistrationStoreResult>;
  requestAccountDeletion(input: {
    readonly accountId: string;
    readonly effectiveAt: Date;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<{ readonly effectiveAt: Date; readonly requestedAt: Date } | null>;
  setLocationConsent?(input: {
    readonly acceptedAt: Date;
    readonly accountId: string;
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly privacyVersion: string;
    readonly requestId: string;
  }): Promise<
    | { readonly kind: 'accepted'; readonly recordedAt: Date }
    | { readonly kind: 'idempotency-conflict' | 'not-found' | 'privacy-version-mismatch' }
  >;
  withdrawConsent(input: {
    readonly accountId: string;
    readonly consent: 'location_processing' | 'privacy' | 'terms';
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly reason?: string;
    readonly requestId: string;
  }): Promise<
    | {
        readonly consent: 'location_processing' | 'privacy' | 'terms';
        readonly kind: 'withdrawn';
        readonly withdrawnAt: Date;
      }
    | { readonly kind: 'idempotency-conflict' | 'not-found' }
  >;
}

export interface AccountServiceOptions {
  readonly consent: CurrentConsentPolicy;
  readonly deletionDelayMs?: number;
}

export class AccountService {
  private readonly clock: Clock;
  private readonly consent: CurrentConsentPolicy;
  private readonly deletionDelayMs: number;
  private readonly eligibility: AdultEligibilityVerifier;
  private readonly locationStops:
    { readonly deleteAccount: (accountId: string) => Promise<void> } | undefined;
  private readonly passwords: PasswordHasher;
  private readonly pushTokens: PushTokenProtector;
  private readonly store: AccountStore;

  constructor(
    dependencies: {
      readonly clock: Clock;
      readonly eligibility: AdultEligibilityVerifier;
      readonly passwords: PasswordHasher;
      readonly pushTokens: PushTokenProtector;
      readonly store: AccountStore;
      readonly locationStops?: { readonly deleteAccount: (accountId: string) => Promise<void> };
    },
    options: AccountServiceOptions,
  ) {
    this.clock = dependencies.clock;
    this.eligibility = dependencies.eligibility;
    this.locationStops = dependencies.locationStops;
    this.passwords = dependencies.passwords;
    this.pushTokens = dependencies.pushTokens;
    this.store = dependencies.store;
    this.consent = options.consent;
    this.deletionDelayMs = options.deletionDelayMs ?? 0;

    if (!Number.isSafeInteger(this.deletionDelayMs) || this.deletionDelayMs < 0) {
      throw new RangeError('Account deletion delay must be a non-negative integer');
    }
  }

  async createAccount(input: CreateAccountInput, requestId: string): Promise<AccountView> {
    const now = this.clock.now();
    this.assertCurrentConsent(input.legalAcceptance, input.locationConsent, now);
    const decision = await this.eligibility.verify(input.adultEligibilityToken, now);
    if (!decision.eligible) {
      throw new ApiModuleError('ACCOUNT_DISABLED', 'Players must be at least 18 years old', 403);
    }

    const passwordHash = await this.passwords.hash(input.password);
    const normalized = {
      displayName: input.displayName.trim(),
      eligibility: {
        attestedAt: decision.attestedAt,
        policyVersion: decision.policyVersion,
      },
      email: input.email.trim().toLowerCase(),
      legalAcceptance: input.legalAcceptance,
      locationConsent: input.locationConsent,
      now,
      passwordHash,
      requestId,
    } as const;
    const result =
      this.store.createOfficePilotAccount === undefined
        ? await this.store.createAccount({
            consent: {
              locationProcessingAcceptedAt:
                input.locationConsent?.acceptedAt ?? input.legalAcceptance.acceptedAt,
              privacyVersion: input.legalAcceptance.privacyVersion,
              termsVersion: input.legalAcceptance.termsVersion,
            },
            displayName: normalized.displayName,
            eligibility: normalized.eligibility,
            email: normalized.email,
            now,
            passwordHash,
            requestId,
          })
        : await this.store.createOfficePilotAccount(normalized);

    if (result.kind === 'email-conflict') {
      throw new ApiModuleError('CONFLICT', 'An account already exists for this email', 409);
    }
    if (input.locationConsent === null && this.store.createOfficePilotAccount === undefined) {
      await this.store.withdrawConsent({
        accountId: result.account.id,
        consent: 'location_processing',
        idempotencyKey: `registration-location-declined:${requestId}`,
        now,
        requestId,
      });
    }
    return result.account;
  }

  async issueEligibilityProof(
    input: AdultEligibilityProofInput,
  ): Promise<IssuedAdultEligibilityProof> {
    if (this.eligibility.issue === undefined) {
      throw new ApiModuleError(
        'INTERNAL_ERROR',
        'Adult-eligibility proof issuance is unavailable',
        500,
      );
    }
    return this.eligibility.issue(input);
  }

  async getAccount(accountId: string): Promise<AccountView> {
    const account = await this.store.getAccount(accountId);
    if (account === null) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The account was not found', 404);
    }
    return account;
  }

  async updateAccount(accountId: string, displayName: string): Promise<AccountView> {
    const account = await this.store.updateDisplayName(
      accountId,
      displayName.trim(),
      this.clock.now(),
    );
    if (account === null) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The account was not found', 404);
    }
    return account;
  }

  async registerDevice(
    accountId: string,
    pathDeviceId: string,
    input: DeviceRegistrationInput,
  ): Promise<DeviceRegistrationView> {
    if (pathDeviceId !== input.deviceId) {
      throw new ApiModuleError('VALIDATION_FAILED', 'Path and body device IDs must match', 400);
    }

    const protectedToken = this.pushTokens.protect(input.pushToken);
    const result = await this.store.registerDevice({
      accountId,
      appVersion: input.appVersion,
      ciphertext: protectedToken.ciphertext,
      deviceId: input.deviceId,
      hash: protectedToken.hash,
      locale: input.locale,
      now: this.clock.now(),
      platform: input.platform,
      timeZone: input.timeZone,
    });
    if (result.kind === 'owned-by-another-account') {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The device was not found', 404);
    }
    return result.registration;
  }

  async requestDeletion(
    accountId: string,
    requestId: string,
  ): Promise<{ readonly effectiveAt: string; readonly requestedAt: string }> {
    const now = this.clock.now();
    const deletion = await this.store.requestAccountDeletion({
      accountId,
      effectiveAt: new Date(now.getTime() + this.deletionDelayMs),
      now,
      requestId,
    });
    if (deletion === null) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The account was not found', 404);
    }
    await this.locationStops?.deleteAccount(accountId);
    return {
      effectiveAt: deletion.effectiveAt.toISOString(),
      requestedAt: deletion.requestedAt.toISOString(),
    };
  }

  async setLocationConsent(
    accountId: string,
    input: {
      readonly acceptedAt: string;
      readonly idempotencyKey: string;
      readonly privacyVersion: string;
    },
    requestId: string,
  ): Promise<{ readonly recordedAt: string; readonly status: 'accepted' }> {
    if (this.store.setLocationConsent === undefined) {
      throw new ApiModuleError(
        'INTERNAL_ERROR',
        'Location-consent persistence is unavailable',
        500,
      );
    }
    const acceptedAt = new Date(input.acceptedAt);
    const now = this.clock.now();
    if (!Number.isFinite(acceptedAt.getTime()) || acceptedAt.getTime() > now.getTime()) {
      throw new ApiModuleError(
        'VALIDATION_FAILED',
        'Location-processing consent time must be a valid past instant',
        400,
      );
    }
    if (input.privacyVersion !== this.consent.privacyVersion) {
      throw new ApiModuleError('CONSENT_REQUIRED', 'Current privacy consent is required', 403);
    }

    const result = await this.store.setLocationConsent({
      acceptedAt,
      accountId,
      idempotencyKey: input.idempotencyKey,
      now,
      privacyVersion: input.privacyVersion,
      requestId,
    });
    if (result.kind === 'not-found') {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The account was not found', 404);
    }
    if (result.kind === 'privacy-version-mismatch') {
      throw new ApiModuleError('CONSENT_REQUIRED', 'Current privacy consent is required', 403);
    }
    if (result.kind === 'idempotency-conflict') {
      throw new ApiModuleError(
        'IDEMPOTENCY_CONFLICT',
        'The idempotency key was used for another consent request',
        409,
      );
    }
    if (result.kind !== 'accepted') {
      throw new ApiModuleError(
        'INTERNAL_ERROR',
        'Location consent returned an invalid result',
        500,
      );
    }
    return { recordedAt: result.recordedAt.toISOString(), status: 'accepted' };
  }

  async withdrawConsent(
    accountId: string,
    input: {
      readonly consent: 'location_processing' | 'privacy' | 'terms';
      readonly idempotencyKey: string;
      readonly reason?: string;
    },
    requestId: string,
  ): Promise<{
    readonly consent: 'location_processing' | 'privacy' | 'terms';
    readonly withdrawnAt: string;
  }> {
    const withdrawal = await this.store.withdrawConsent({
      accountId,
      consent: input.consent,
      idempotencyKey: input.idempotencyKey,
      now: this.clock.now(),
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      requestId,
    });
    if (withdrawal.kind === 'not-found') {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The account was not found', 404);
    }
    if (withdrawal.kind === 'idempotency-conflict') {
      throw new ApiModuleError(
        'IDEMPOTENCY_CONFLICT',
        'The idempotency key was used for another consent withdrawal',
        409,
      );
    }
    if (withdrawal.kind !== 'withdrawn') {
      throw new ApiModuleError(
        'INTERNAL_ERROR',
        'Consent withdrawal returned an invalid result',
        500,
      );
    }
    await this.locationStops?.deleteAccount(accountId);
    return {
      consent: withdrawal.consent,
      withdrawnAt: withdrawal.withdrawnAt.toISOString(),
    };
  }

  private assertCurrentConsent(
    legalAcceptance: LegalAcceptanceSubmission,
    locationConsent: { readonly acceptedAt: string } | null,
    now: Date,
  ): void {
    if (
      legalAcceptance.termsVersion !== this.consent.termsVersion ||
      legalAcceptance.privacyVersion !== this.consent.privacyVersion
    ) {
      throw new ApiModuleError(
        'CONSENT_REQUIRED',
        'Current terms and privacy consent are required',
        403,
      );
    }

    const legalAcceptedAt = new Date(legalAcceptance.acceptedAt);
    if (!Number.isFinite(legalAcceptedAt.getTime()) || legalAcceptedAt.getTime() > now.getTime()) {
      throw new ApiModuleError(
        'VALIDATION_FAILED',
        'Terms and privacy acceptance time must be a valid past instant',
        400,
      );
    }

    const locationAcceptedAt =
      locationConsent === null ? null : new Date(locationConsent.acceptedAt);
    if (
      locationAcceptedAt !== null &&
      (!Number.isFinite(locationAcceptedAt.getTime()) ||
        locationAcceptedAt.getTime() > now.getTime())
    ) {
      throw new ApiModuleError(
        'VALIDATION_FAILED',
        'Location-processing consent time must be a valid past instant',
        400,
      );
    }
  }
}

export function createAccountService(
  dependencies: ConstructorParameters<typeof AccountService>[0],
  options: AccountServiceOptions,
): AccountService {
  return new AccountService(dependencies, options);
}
