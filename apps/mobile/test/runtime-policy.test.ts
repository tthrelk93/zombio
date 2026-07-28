import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/platform/runtime', () => ({
  getMobilePlatformPorts: vi.fn(),
}));
vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: { easProjectId: '32acb91f-49b5-4f50-b6d8-dcc82bbf271a' },
    },
  },
}));

import type { ApiClient } from '../src/api';
import { SessionStore } from '../src/auth/session-store';
import { LocationController } from '../src/location/location-service';
import { registerPushDevice } from '../src/notifications';
import type { BackgroundTaskHandler, MobilePlatformPorts } from '../src/platform/ports';
import { createWebPlatformPorts } from '../src/platform/web-adapters';

const ROUND_ID = '00000001-0000-4000-8000-000000000001';

describe('mobile runtime privacy policy', () => {
  it('keeps unsent location samples in memory and drops a failed batch', async () => {
    let handler: BackgroundTaskHandler | null = null;
    const base = createWebPlatformPorts();
    const storageWrite = vi.spyOn(base.storage, 'setItem');
    const ports: MobilePlatformPorts = {
      ...base,
      tasks: {
        isTaskDefined: () => false,
        defineTask: (_name, task) => {
          handler = task;
        },
      },
    };
    const uploadLocationBatch = vi.fn().mockRejectedValue(new Error('offline'));
    const controller = new LocationController(
      ports,
      () => ({ uploadLocationBatch }) as unknown as ApiClient,
    );

    await controller.start(ROUND_ID);
    expect(handler).not.toBeNull();
    const capturedHandler = handler as unknown as BackgroundTaskHandler;
    await capturedHandler({
      data: {
        locations: [0, 1, 2].map((sequence) => ({
          coords: { accuracy: 5, latitude: 45, longitude: -122, speed: null },
          timestamp: Date.UTC(2026, 0, 1, 0, 0, sequence * 3),
        })),
      },
    });

    expect(uploadLocationBatch).toHaveBeenCalledOnce();
    expect(controller.pendingSampleCount()).toBe(0);
    expect(storageWrite).not.toHaveBeenCalled();
  });

  it('stops an orphaned native task on cold start without resuming tracking', async () => {
    const base = createWebPlatformPorts();
    await base.location.startUpdates('zombio-active-round-location-v1', {
      accuracy: 'high',
      activityType: 'other',
      deferredUpdatesDistance: 0,
      deferredUpdatesInterval: 10_000,
      distanceInterval: 0,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      timeInterval: 3_333,
    });
    const stopUpdates = vi.spyOn(base.location, 'stopUpdates');
    const controller = new LocationController(base, () => ({}) as ApiClient);

    await controller.ensureInactiveAfterColdStart();

    expect(stopUpdates).toHaveBeenCalledWith('zombio-active-round-location-v1');
    expect(await controller.isTracking(ROUND_ID)).toBe(false);
  });

  it('registers the Expo token associated with the sealed EAS project', async () => {
    const base = createWebPlatformPorts();
    const getExpoPushToken = vi.fn().mockResolvedValue('ExpoPushToken[pilot-device-token]');
    const ports: MobilePlatformPorts = {
      ...base,
      operatingSystem: 'ios',
      notifications: {
        ...base.notifications,
        isPhysicalDevice: true,
        getExpoPushToken,
      },
    };
    const sessions = new SessionStore(ports.secureStorage);
    const registerDevice = vi.fn().mockResolvedValue(undefined);

    await registerPushDevice({ registerDevice } as unknown as ApiClient, sessions, ports);

    expect(getExpoPushToken).toHaveBeenCalledWith('32acb91f-49b5-4f50-b6d8-dcc82bbf271a');
    expect(registerDevice).toHaveBeenCalledWith(
      expect.objectContaining({ pushToken: 'ExpoPushToken[pilot-device-token]' }),
    );
  });
});
