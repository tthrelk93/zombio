function randomHex(length: number): string {
  let result = '';
  while (result.length < length) {
    result += Math.floor(Math.random() * 0x1_0000)
      .toString(16)
      .padStart(4, '0');
  }
  return result.slice(0, length);
}

export function createUuid(): string {
  const segment = randomHex(32).split('');
  segment[12] = '4';
  const variant = Number.parseInt(segment[16] ?? '0', 16);
  segment[16] = ((variant & 0x3) | 0x8).toString(16);
  const value = segment.join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export function createIdempotencyKey(scope: string): string {
  return `${scope}-${Date.now()}-${randomHex(24)}`;
}

export function createRequestId(scope: string): string {
  return `${scope}-${Date.now()}-${randomHex(12)}`;
}

