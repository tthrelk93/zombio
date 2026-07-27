import { PushPayloadSchema } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('notifications project canary', () => {
  it('collects the privacy-safe push contract', () => {
    expect(
      PushPayloadSchema.safeParse({
        version: 1,
        notificationId: '00000001-0000-4000-8000-000000000001',
        roundId: '00000001-0000-4000-8000-000000000002',
        type: 'round.started',
        startsAt: '2026-01-01T00:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});
