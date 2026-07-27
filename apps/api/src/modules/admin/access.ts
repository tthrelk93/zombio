import { ApiModuleError } from '../auth/errors';
import type { Clock } from '../auth/tokens';
import type {
  AdministratorIdentityStore,
  AdministratorRateLimiter,
  AuthenticatedSessionPrincipal,
  AuthorizedAdministrator,
} from './types';

interface RateBucket {
  count: number;
  windowStartedAt: number;
}

export class FixedWindowAdministratorRateLimiter implements AdministratorRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  constructor(
    private readonly limit = 120,
    private readonly windowMs = 60_000,
  ) {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      !Number.isSafeInteger(windowMs) ||
      windowMs < 1
    ) {
      throw new RangeError('Administrator rate limits must use positive whole numbers');
    }
  }

  consume(input: {
    readonly accountId: string;
    readonly action: string;
    readonly now: Date;
  }): boolean {
    const key = `${input.accountId}:${input.action}`;
    const timestamp = input.now.getTime();
    const current = this.buckets.get(key);
    if (current === undefined || timestamp - current.windowStartedAt >= this.windowMs) {
      this.buckets.set(key, { count: 1, windowStartedAt: timestamp });
      return true;
    }
    if (current.count >= this.limit) return false;
    current.count += 1;
    return true;
  }
}

export class AdministratorAccess {
  private readonly administratorAccountIds: ReadonlySet<string>;
  private readonly clock: Clock;
  private readonly limiter: AdministratorRateLimiter;
  private readonly store: AdministratorIdentityStore;

  constructor(
    dependencies: {
      readonly clock: Clock;
      readonly limiter?: AdministratorRateLimiter;
      readonly store: AdministratorIdentityStore;
    },
    administratorAccountIds: Iterable<string>,
  ) {
    this.clock = dependencies.clock;
    this.limiter = dependencies.limiter ?? new FixedWindowAdministratorRateLimiter();
    this.store = dependencies.store;
    this.administratorAccountIds = new Set(administratorAccountIds);
  }

  async authorize(
    principal: AuthenticatedSessionPrincipal,
    action: string,
  ): Promise<AuthorizedAdministrator> {
    if (!this.administratorAccountIds.has(principal.accountId)) {
      throw new ApiModuleError('AUTH_REQUIRED', 'Administrator access is required', 403);
    }
    const identity = await this.store.findAdministratorIdentity(principal.accountId);
    if (identity === null) {
      throw new ApiModuleError('AUTH_REQUIRED', 'Administrator access is required', 403);
    }
    const allowed = await this.limiter.consume({
      accountId: principal.accountId,
      action,
      now: this.clock.now(),
    });
    if (!allowed) {
      throw new ApiModuleError(
        'RATE_LIMITED',
        'The administrator action is temporarily rate limited',
        429,
        {
          retryable: true,
        },
      );
    }
    return {
      accountId: principal.accountId,
      identity,
      playerId: principal.playerId,
      sessionId: principal.sessionId,
    };
  }
}
