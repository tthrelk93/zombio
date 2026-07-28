import { PushPayloadSchema } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('notification contract canary', () => {
  it('keeps push payloads free of precise location data', () => {
    const payload = PushPayloadSchema.parse({
      version: 1,
      notificationId: '00000001-0000-4000-8000-000000000001',
      roundId: '00000001-0000-4000-8000-000000000002',
      type: 'round.started',
      startsAt: '2026-01-01T00:00:00.000Z',
    });
    expect(payload).not.toHaveProperty('coordinates');
  });
});
