import { PushPayloadSchema, type PushPayload } from '@zombio/contracts';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { type ApiClient } from './api';
import { type SessionStore } from './auth/session-store';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export interface PushRegistrationResult {
  readonly granted: boolean;
  readonly reason: 'permission' | 'simulator' | 'unsupported' | null;
}

export async function registerPushDevice(
  api: ApiClient,
  sessions: SessionStore,
): Promise<PushRegistrationResult> {
  if (!Device.isDevice) {
    return { granted: false, reason: 'simulator' };
  }
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return { granted: false, reason: 'unsupported' };
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('gameplay', {
      importance: Notifications.AndroidImportance.HIGH,
      name: 'Gameplay alerts',
      vibrationPattern: [0, 250, 250, 250],
    });
  }

  let permissions = await Notifications.getPermissionsAsync();
  if (permissions.status !== Notifications.PermissionStatus.GRANTED) {
    permissions = await Notifications.requestPermissionsAsync();
  }
  if (permissions.status !== Notifications.PermissionStatus.GRANTED) {
    return { granted: false, reason: 'permission' };
  }

  const nativeToken = await Notifications.getDevicePushTokenAsync();
  const pushToken =
    typeof nativeToken.data === 'string' ? nativeToken.data : JSON.stringify(nativeToken.data);
  const resolved = Intl.DateTimeFormat().resolvedOptions();
  await api.registerDevice({
    deviceId: await sessions.deviceId(),
    platform: Platform.OS,
    pushToken,
    appVersion: Constants.expoConfig?.version ?? '0.1.0',
    locale: resolved.locale,
    timeZone: resolved.timeZone,
  });
  return { granted: true, reason: null };
}

export function observePushPayloads(onPayload: (payload: PushPayload) => void): () => void {
  const handleData = (data: unknown) => {
    const parsed = PushPayloadSchema.safeParse(data);
    if (parsed.success) {
      onPayload(parsed.data);
    }
  };
  const received = Notifications.addNotificationReceivedListener((notification) => {
    handleData(notification.request.content.data);
  });
  const responded = Notifications.addNotificationResponseReceivedListener((response) => {
    handleData(response.notification.request.content.data);
  });
  return () => {
    received.remove();
    responded.remove();
  };
}

