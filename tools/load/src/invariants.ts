import type { InvariantFailure, InvariantReport } from './types';

export class InvariantCollector {
  private checkCount = 0;
  private readonly failureList: InvariantFailure[] = [];

  check(condition: boolean, code: string, message: string): void {
    this.checkCount += 1;
    if (!condition) {
      this.failureList.push({ code, message });
    }
  }

  report(): InvariantReport {
    return {
      checks: this.checkCount,
      failureCount: this.failureList.length,
      failures: this.failureList.map((failure) => ({ ...failure })),
    };
  }
}

export function containsCoordinateFields(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsCoordinateFields);
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, child]) =>
        key === 'latitudeDegrees' || key === 'longitudeDegrees' || containsCoordinateFields(child),
    );
  }
  return false;
}
