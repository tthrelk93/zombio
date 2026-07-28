import { OfficePilotPushPayloadSchema, type OfficePilotPushPayload } from '@zombio/contracts';

import { type ApiClient } from './api';
import { type SessionStore } from './auth/session-store';
import { configuredEasProjectId } from './config';
import type { MobilePlatformPorts } from './platform/ports';
import { getMobilePlatformPorts } from './platform/runtime';

export function configurePushPresentation(
  ports: MobilePlatformPorts = getMobilePlatformPorts(),
): void {
  ports.notifications.configureForegroundPresentation();
}

export interface PushRegistrationResult {
  readonly granted: boolean;
  readonly reason: 'permission' | 'simulator' | 'unsupported' | null;
}

export async function registerPushDevice(
  api: ApiClient,
  sessions: SessionStore,
  ports: MobilePlatformPorts = getMobilePlatformPorts(),
): Promise<PushRegistrationResult> {
  if (ports.operatingSystem !== 'ios' && ports.operatingSystem !== 'android') {
    return { granted: false, reason: 'unsupported' };
  }
  if (!ports.notifications.isPhysicalDevice) {
    return { granted: false, reason: 'simulator' };
  }

  if (ports.operatingSystem === 'android') {
    await ports.notifications.configureAndroidChannel();
  }

  if (!(await ports.notifications.requestPermission())) {
    return { granted: false, reason: 'permission' };
  }

  const pushToken = await ports.notifications.getExpoPushToken(configuredEasProjectId());
  const resolved = Intl.DateTimeFormat().resolvedOptions();
  await api.registerDevice({
    deviceId: await sessions.deviceId(),
    platform: ports.operatingSystem,
    pushToken,
    appVersion: ports.appVersion,
    locale: resolved.locale,
    timeZone: resolved.timeZone,
  });
  return { granted: true, reason: null };
}

export function observePushPayloads(
  onPayload: (payload: OfficePilotPushPayload) => void,
  ports: MobilePlatformPorts = getMobilePlatformPorts(),
): () => void {
  const handleData = (data: unknown) => {
    const parsed = OfficePilotPushPayloadSchema.safeParse(data);
    if (parsed.success) {
      onPayload(parsed.data);
    }
  };
  return ports.notifications.observeData(handleData);
}
