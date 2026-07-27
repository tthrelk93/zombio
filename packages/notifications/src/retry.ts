export interface RetryPolicy {
  readonly baseDelayMs: number;
  readonly maximumDelayMs: number;
  readonly maximumAttempts: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = Object.freeze({
  baseDelayMs: 1_000,
  maximumDelayMs: 5 * 60_000,
  maximumAttempts: 6,
});

export function retryDelayMs(attempt: number, policy: RetryPolicy = DEFAULT_RETRY_POLICY): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new RangeError('Retry attempt must be a positive integer');
  }
  if (
    !Number.isSafeInteger(policy.baseDelayMs) ||
    policy.baseDelayMs < 1 ||
    !Number.isSafeInteger(policy.maximumDelayMs) ||
    policy.maximumDelayMs < policy.baseDelayMs ||
    !Number.isSafeInteger(policy.maximumAttempts) ||
    policy.maximumAttempts < 1
  ) {
    throw new RangeError('Retry policy contains invalid limits');
  }
  return Math.min(policy.maximumDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
}
