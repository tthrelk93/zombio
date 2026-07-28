export class FixedWindowThrottle {
  private windowStartedAtMs: number | null = null;
  private used = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs = 1_000,
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError('Throttle limit must be a positive integer');
    }
    if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new RangeError('Throttle window must be a positive integer');
    }
  }

  take(requested: number, now: Date): number {
    if (!Number.isSafeInteger(requested) || requested < 0) {
      throw new RangeError('Requested capacity must be a non-negative integer');
    }
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) {
      throw new RangeError('Throttle requires a valid instant');
    }
    if (this.windowStartedAtMs === null || nowMs - this.windowStartedAtMs >= this.windowMs) {
      this.windowStartedAtMs = nowMs;
      this.used = 0;
    }
    const granted = Math.min(requested, Math.max(0, this.limit - this.used));
    this.used += granted;
    return granted;
  }
}
