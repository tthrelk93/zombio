export interface IdSequence {
  next(): string;
}

export class DeterministicIdSequence implements IdSequence {
  #value: bigint;

  constructor(seed = 1) {
    if (!Number.isSafeInteger(seed) || seed < 0) {
      throw new Error('seed must be a non-negative safe integer');
    }
    this.#value = BigInt(seed);
  }

  next(): string {
    const suffix = this.#value.toString(16).padStart(12, '0');
    if (suffix.length > 12)
      throw new Error('deterministic ID sequence exhausted');
    this.#value += 1n;
    return `00000000-0000-4000-8000-${suffix}`;
  }
}
