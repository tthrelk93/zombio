import { describe, expect, it } from 'vitest';

import { notificationContractCanary } from './consumer';

describe('office-pilot notification contract', () => {
  it('allows privacy-safe final-stand push and websocket events', () => {
    expect(
      notificationContractCanary.deviceRegistration.safeParse({
        appVersion: '0.2.0',
        deviceId: '00000001-0000-4000-8000-000000000010',
        locale: 'en-US',
        platform: 'ios',
        pushToken: 'native-apns-token',
        timeZone: 'America/Los_Angeles',
      }).success,
    ).toBe(false);
    expect(
      notificationContractCanary.push.parse({
        finalStandEndsAt: '2026-01-01T00:30:00.000Z',
        finalStandStartedAt: '2026-01-01T00:00:00.000Z',
        notificationId: '00000001-0000-4000-8000-000000000001',
        roundId: '00000001-0000-4000-8000-000000000002',
        type: 'round.final_stand_started',
        safetyEndsAt: '2026-01-01T08:00:00.000Z',
        version: 1,
      }).type,
    ).toBe('round.final_stand_started');
  });
});
