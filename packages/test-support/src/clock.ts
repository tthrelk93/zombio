export interface Clock {
  now(): Date;
}

export class FakeClock implements Clock {
  readonly #initialEpochMs: number;
  #elapsedMs = 0;

  constructor(initial: Date | string = '2026-01-01T00:00:00.000Z') {
    this.#initialEpochMs = new Date(initial).getTime();
    if (!Number.isFinite(this.#initialEpochMs)) {
      throw new Error('FakeClock requires a valid initial timestamp');
    }
  }

  now(): Date {
    return new Date(this.#initialEpochMs + this.#elapsedMs);
  }

  advanceByMs(durationMs: number): Date {
    if (!Number.isInteger(durationMs) || durationMs < 0) {
      throw new Error('durationMs must be a non-negative integer');
    }
    this.#elapsedMs += durationMs;
    return this.now();
  }

  set(instant: Date | string): Date {
    const nextEpochMs = new Date(instant).getTime();
    if (!Number.isFinite(nextEpochMs) || nextEpochMs < this.#initialEpochMs) {
      throw new Error('FakeClock cannot move before its initial instant');
    }
    this.#elapsedMs = nextEpochMs - this.#initialEpochMs;
    return this.now();
  }
}
