export interface TestClock {
  now(): Date;
}

export class ManualClock implements TestClock {
  private currentMs: number;

  constructor(start: Date | string = '2026-01-01T00:00:00.000Z') {
    this.currentMs = new Date(start).getTime();
    if (!Number.isFinite(this.currentMs)) {
      throw new TypeError('ManualClock requires a valid starting instant');
    }
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  advanceBy(milliseconds: number): Date {
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) {
      throw new RangeError('Clock advancement must be a non-negative integer');
    }
    this.currentMs += milliseconds;
    return this.now();
  }

  set(instant: Date | string): Date {
    const next = new Date(instant).getTime();
    if (!Number.isFinite(next) || next < this.currentMs) {
      throw new RangeError('ManualClock cannot move backward or to an invalid instant');
    }
    this.currentMs = next;
    return this.now();
  }
}
