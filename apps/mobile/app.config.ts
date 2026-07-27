import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'ZombIO',
  slug: 'zombio',
  version: '0.1.0',
  orientation: 'portrait',
  scheme: 'zombio',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'io.zombio.mobile',
    supportsTablet: false,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'ZombIO uses your location to determine whether another player is nearby during a round.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'ZombIO uses background location while you participate in a round so the server can verify nearby-player events.',
      UIBackgroundModes: ['location', 'remote-notification'],
    },
  },
  android: {
    package: 'io.zombio.mobile',
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'POST_NOTIFICATIONS',
    ],
  },
  web: {
    bundler: 'metro',
  },
  plugins: [
    'expo-dev-client',
    [
      'expo-location',
      {
        isAndroidBackgroundLocationEnabled: true,
        isIosBackgroundLocationEnabled: true,
        locationWhenInUsePermission:
          'ZombIO uses your location to determine whether another player is nearby during a round.',
        locationAlwaysAndWhenInUsePermission:
          'ZombIO uses background location while you participate in a round so the server can verify nearby-player events.',
      },
    ],
    [
      'expo-notifications',
      {
        defaultChannel: 'gameplay',
      },
    ],
    'expo-secure-store',
  ],
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'https://api.zombio.test:8443/api/v1',
    requiresDevelopmentBuild: true,
  },
};

export default config;
