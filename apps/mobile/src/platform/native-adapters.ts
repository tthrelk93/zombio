import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { AppState, Linking, Platform } from 'react-native';

import type { MobileOperatingSystem, MobilePlatformPorts, SocketLike } from './ports';

interface ReactNativeWebSocketOptions {
  readonly headers?: Readonly<Record<string, string>>;
}

type ReactNativeWebSocketConstructor = new (
  url: string,
  protocols?: string | readonly string[],
  options?: ReactNativeWebSocketOptions,
) => WebSocket;

export function createNativePlatformPorts(): MobilePlatformPorts {
  const operatingSystem = Platform.OS as MobileOperatingSystem;

  return {
    appVersion: Constants.expoConfig?.version ?? '0.1.0',
    lifecycle: {
      get currentState() {
        return AppState.currentState;
      },
      observe(onChange) {
        const subscription = AppState.addEventListener('change', onChange);
        return () => subscription.remove();
      },
    },
    linking: {
      getInitialUrl: () => Linking.getInitialURL(),
      observe(onUrl) {
        const subscription = Linking.addEventListener('url', ({ url }) => onUrl(url));
        return () => subscription.remove();
      },
    },
    location: {
      highAccuracy: Location.Accuracy.High,
      otherActivityType: Location.ActivityType.Other,
      hasServicesEnabled: () => Location.hasServicesEnabledAsync(),
      async requestForegroundPermission() {
        return (
          (await Location.requestForegroundPermissionsAsync()).status ===
          Location.PermissionStatus.GRANTED
        );
      },
      isBackgroundLocationAvailable: () => Location.isBackgroundLocationAvailableAsync(),
      async requestBackgroundPermission() {
        return (
          (await Location.requestBackgroundPermissionsAsync()).status ===
          Location.PermissionStatus.GRANTED
        );
      },
      hasStartedUpdates: (taskName) => Location.hasStartedLocationUpdatesAsync(taskName),
      startUpdates: (taskName, options) =>
        Location.startLocationUpdatesAsync(taskName, options as Location.LocationTaskOptions),
      stopUpdates: (taskName) => Location.stopLocationUpdatesAsync(taskName),
    },
    notifications: {
      isPhysicalDevice: Device.isDevice,
      configureForegroundPresentation() {
        Notifications.setNotificationHandler({
          handleNotification: async () => ({
            shouldPlaySound: false,
            shouldSetBadge: false,
            shouldShowBanner: true,
            shouldShowList: true,
          }),
        });
      },
      async configureAndroidChannel() {
        await Notifications.setNotificationChannelAsync('gameplay', {
          importance: Notifications.AndroidImportance.HIGH,
          name: 'Gameplay alerts',
          vibrationPattern: [0, 250, 250, 250],
        });
      },
      async requestPermission() {
        let permissions = await Notifications.getPermissionsAsync();
        if (permissions.status !== Notifications.PermissionStatus.GRANTED) {
          permissions = await Notifications.requestPermissionsAsync();
        }
        return permissions.status === Notifications.PermissionStatus.GRANTED;
      },
      async getDevicePushToken() {
        const token = await Notifications.getDevicePushTokenAsync();
        return typeof token.data === 'string' ? token.data : JSON.stringify(token.data);
      },
      observeData(onData) {
        const received = Notifications.addNotificationReceivedListener((notification) => {
          onData(notification.request.content.data);
        });
        const responded = Notifications.addNotificationResponseReceivedListener((response) => {
          onData(response.notification.request.content.data);
        });
        return () => {
          received.remove();
          responded.remove();
        };
      },
    },
    operatingSystem,
    secureStorage: {
      getItem: (key) => SecureStore.getItemAsync(key),
      setItem: (key, value) => SecureStore.setItemAsync(key, value),
      removeItem: (key) => SecureStore.deleteItemAsync(key),
    },
    socketTransport: {
      openReadyState: WebSocket.OPEN,
      open({ accessToken, protocols, resumeToken, url }) {
        const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
        if (resumeToken) {
          headers['X-Zombio-Resume-Token'] = resumeToken;
        }
        const SocketConstructor = WebSocket as unknown as ReactNativeWebSocketConstructor;
        return new SocketConstructor(url, protocols, { headers }) as unknown as SocketLike;
      },
    },
    storage: {
      getItem: (key) => AsyncStorage.getItem(key),
      setItem: (key, value) => AsyncStorage.setItem(key, value),
      removeItem: (key) => AsyncStorage.removeItem(key),
      multiSet: (entries) => AsyncStorage.multiSet(entries.map((entry) => [...entry])),
      multiRemove: (keys) => AsyncStorage.multiRemove([...keys]),
    },
    tasks: {
      isTaskDefined: (taskName) => TaskManager.isTaskDefined(taskName),
      defineTask(taskName, handler) {
        TaskManager.defineTask(taskName, async ({ data, error }) => {
          await handler({ data, error });
        });
      },
    },
  };
}
