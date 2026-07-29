import { createHash, randomBytes } from 'node:crypto';

import { RETENTION } from '@zombio/contracts';

import { ApiModuleError } from '../auth/errors';
import type { Clock } from '../auth/tokens';

export interface PublicDeletionStore {
  completePublicDeletion(input: {
    readonly now: Date;
    readonly requestId: string;
    readonly tokenHash: Uint8Array;
  }): Promise<{
    readonly accountId: string;
    readonly effectiveAt: Date;
    readonly requestedAt: Date;
  } | null>;
  createPublicDeletionVerification(input: {
    readonly expiresAt: Date;
    readonly normalizedEmail: string;
    readonly now: Date;
    readonly tokenHash: Uint8Array;
  }): Promise<{ readonly accountId: string; readonly email: string } | null>;
}

export interface DeletionEmailSender {
  sendVerification(input: {
    readonly expiresAt: Date;
    readonly to: string;
    readonly verificationUrl: string;
  }): Promise<void>;
}

export interface PublicDeletionRateLimiter {
  allow(key: string, now: Date): boolean | Promise<boolean>;
}

export interface DeletionServiceOptions {
  readonly publicBaseUrl: string;
  readonly verificationLifetimeMs?: number;
}

export class InMemoryPublicDeletionRateLimiter implements PublicDeletionRateLimiter {
  private readonly attempts = new Map<string, number[]>();

  constructor(
    private readonly maximumAttempts = 3,
    private readonly windowMs = 60 * 60_000,
  ) {
    if (!Number.isSafeInteger(maximumAttempts) || maximumAttempts < 1) {
      throw new RangeError('Public deletion rate limits must allow at least one attempt');
    }
  }

  allow(key: string, now: Date): boolean {
    const cutoff = now.getTime() - this.windowMs;
    const recent = (this.attempts.get(key) ?? []).filter((value) => value > cutoff);
    if (recent.length >= this.maximumAttempts) {
      this.attempts.set(key, recent);
      return false;
    }
    recent.push(now.getTime());
    this.attempts.set(key, recent);
    return true;
  }
}

export class DeletionService {
  private readonly clock: Clock;
  private readonly email: DeletionEmailSender;
  private readonly locationStops:
    { readonly deleteAccount: (accountId: string) => Promise<void> } | undefined;
  private readonly publicBaseUrl: string;
  private readonly rateLimiter: PublicDeletionRateLimiter;
  private readonly store: PublicDeletionStore;
  private readonly verificationLifetimeMs: number;
  private readonly onDeliveryFailure: (() => void) | undefined;

  constructor(
    dependencies: {
      readonly clock: Clock;
      readonly email: DeletionEmailSender;
      readonly rateLimiter: PublicDeletionRateLimiter;
      readonly store: PublicDeletionStore;
      readonly locationStops?: { readonly deleteAccount: (accountId: string) => Promise<void> };
      readonly onDeliveryFailure?: () => void;
    },
    options: DeletionServiceOptions,
  ) {
    this.clock = dependencies.clock;
    this.email = dependencies.email;
    this.locationStops = dependencies.locationStops;
    this.onDeliveryFailure = dependencies.onDeliveryFailure;
    this.rateLimiter = dependencies.rateLimiter;
    this.store = dependencies.store;
    this.publicBaseUrl = new URL(options.publicBaseUrl).toString().replace(/\/$/u, '');
    this.verificationLifetimeMs =
      options.verificationLifetimeMs ?? RETENTION.deletionVerificationMs;
    if (
      !Number.isSafeInteger(this.verificationLifetimeMs) ||
      this.verificationLifetimeMs < 1 ||
      this.verificationLifetimeMs > RETENTION.deletionVerificationMs
    ) {
      throw new RangeError('Deletion verification links may live for at most 30 minutes');
    }
  }

  async requestPublicDeletion(email: string): Promise<{ readonly accepted: true }> {
    const now = this.clock.now();
    const normalizedEmail = email.trim().toLowerCase();
    const rateLimitKey = createHash('sha256').update(normalizedEmail, 'utf8').digest('hex');
    if (!(await this.rateLimiter.allow(rateLimitKey, now))) return { accepted: true };

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + this.verificationLifetimeMs);
    const account = await this.store.createPublicDeletionVerification({
      expiresAt,
      normalizedEmail,
      now,
      tokenHash: hashToken(token),
    });
    if (account === null) return { accepted: true };

    const verificationUrl = `${this.publicBaseUrl}/deletion#token=${encodeURIComponent(token)}`;
    void this.email
      .sendVerification({ expiresAt, to: account.email, verificationUrl })
      .catch(() => this.onDeliveryFailure?.());
    return { accepted: true };
  }

  async verifyPublicDeletion(
    token: string,
    requestId: string,
  ): Promise<{ readonly accepted: true; readonly requestedAt: string }> {
    const completion = await this.store.completePublicDeletion({
      now: this.clock.now(),
      requestId,
      tokenHash: hashToken(token),
    });
    if (completion === null) {
      throw new ApiModuleError(
        'AUTH_INVALID_CREDENTIALS',
        'The deletion verification link is invalid or expired',
        400,
      );
    }
    await this.locationStops?.deleteAccount(completion.accountId);
    return { accepted: true, requestedAt: completion.requestedAt.toISOString() };
  }
}

export function createDeletionService(
  dependencies: ConstructorParameters<typeof DeletionService>[0],
  options: DeletionServiceOptions,
): DeletionService {
  return new DeletionService(dependencies, options);
}

function hashToken(token: string): Uint8Array {
  return createHash('sha256').update(token, 'utf8').digest();
}
