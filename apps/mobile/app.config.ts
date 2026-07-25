import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'ZombIO',
  slug: 'zombio',
  scheme: 'zombio',
  version: '0.1.0',
  platforms: ['ios', 'android'],
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'com.zombio.mobile',
    supportsTablet: false,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'ZombIO uses your location to determine nearby game encounters while you play.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'ZombIO uses background location during an active round so encounters can continue when the screen is locked.',
      NSLocationAlwaysUsageDescription:
        'ZombIO uses background location only while you participate in an active round.',
      UIBackgroundModes: ['location', 'remote-notification', 'fetch'],
    },
  },
  android: {
    package: 'com.zombio.mobile',
    permissions: [
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.RECEIVE_BOOT_COMPLETED',
      'android.permission.VIBRATE',
    ],
  },
  plugins: [
    'expo-dev-client',
    'expo-router',
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'ZombIO uses your location to determine nearby game encounters while you play.',
        locationAlwaysAndWhenInUsePermission:
          'ZombIO uses background location during an active round so encounters can continue when the screen is locked.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    ['expo-notifications', { sounds: [] }],
    ['expo-secure-store', { configureAndroidBackup: true }],
  ],
  extra: {
    runtime: {
      requiresDevelopmentBuild: true,
      expoGoSupported: false,
    },
    privacy: {
      preciseLocationStorage: 'transient-memory-only',
    },
  },
  experiments: {
    typedRoutes: true,
  },
};

export default config;
