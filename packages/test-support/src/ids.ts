export class DeterministicIdFactory {
  private counter = 0;

  constructor(private readonly namespace = 1) {
    if (!Number.isSafeInteger(namespace) || namespace < 0 || namespace > 0xffffffff) {
      throw new RangeError('ID namespace must be a 32-bit non-negative integer');
    }
  }

  next(): string {
    this.counter += 1;
    const namespace = this.namespace.toString(16).padStart(8, '0');
    const counter = this.counter.toString(16).padStart(12, '0');
    return `${namespace}-0000-4000-8000-${counter}`;
  }
}
