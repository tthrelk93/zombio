import { JoinRoundRequestSchema } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('round join contract', () => {
  it('requires an invite code', () => {
    expect(
      JoinRoundRequestSchema.safeParse({ idempotencyKey: 'validation-key-0001' }).success,
    ).toBe(false);
    expect(
      JoinRoundRequestSchema.parse({
        inviteCode: 'ROUND-INVITE-0001',
        idempotencyKey: 'validation-key-0001',
      }).inviteCode,
    ).toBe('ROUND-INVITE-0001');
  });
});
