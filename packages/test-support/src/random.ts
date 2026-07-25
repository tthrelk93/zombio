export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    if (!Number.isSafeInteger(seed)) {
      throw new TypeError('Seed must be a safe integer');
    }
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let value = this.state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  }

  integer(minimum: number, maximumExclusive: number): number {
    if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximumExclusive)) {
      throw new TypeError('Bounds must be safe integers');
    }
    if (maximumExclusive <= minimum) {
      throw new RangeError('Maximum must be greater than minimum');
    }
    return minimum + Math.floor(this.next() * (maximumExclusive - minimum));
  }

  pick<T>(values: readonly T[]): T {
    if (values.length === 0) {
      throw new RangeError('Cannot pick from an empty collection');
    }
    return values[this.integer(0, values.length)] as T;
  }
}
