import { CreateSafetyBlockRequestSchema } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('safety contract canary', () => {
  it('parses a privacy-safe player block', () => {
    expect(
      CreateSafetyBlockRequestSchema.parse({
        blockedPlayerId: '00000001-0000-4000-8000-000000000001',
        idempotencyKey: 'validation-key-0001',
      }).blockedPlayerId,
    ).toBe('00000001-0000-4000-8000-000000000001');
  });
});
