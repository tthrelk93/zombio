import type { ExpoConfig } from 'expo/config';

const easProjectId =
  process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? '32acb91f-49b5-4f50-b6d8-dcc82bbf271a';
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'https://api.zombio.app/api/v1';
const joinUrl = process.env.EXPO_PUBLIC_JOIN_URL ?? 'https://www.zombio.app/join';

const config: ExpoConfig = {
  name: 'ZombIO',
  slug: 'zombio',
  version: '0.2.0',
  icon: './assets/icon.png',
  orientation: 'portrait',
  scheme: 'zombio',
  userInterfaceStyle: 'automatic',
  ios: {
    buildNumber: '1',
    bundleIdentifier: 'io.zombio.mobile',
    icon: './assets/icon.png',
    supportsTablet: false,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'ZombIO uses your precise location during an active round to verify when participating players are close enough for game events. Other players never see your location.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'ZombIO uses your precise location during an active round, including while the app is in the background, to verify nearby-player events. Tracking stops when you stop tracking, leave the round, withdraw consent, or the round ends.',
      UIBackgroundModes: ['location', 'remote-notification'],
    },
  },
  android: {
    versionCode: 1,
    package: 'io.zombio.mobile',
    adaptiveIcon: {
      backgroundColor: '#08120B',
      foregroundImage: './assets/adaptive-icon.png',
      monochromeImage: './assets/notification-icon.png',
    },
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
          'ZombIO uses your precise location during an active round to verify when participating players are close enough for game events. Other players never see your location.',
        locationAlwaysAndWhenInUsePermission:
          'ZombIO uses your precise location during an active round, including while the app is in the background, to verify nearby-player events. Tracking stops when you stop tracking, leave the round, withdraw consent, or the round ends.',
      },
    ],
    [
      'expo-notifications',
      {
        defaultChannel: 'gameplay',
        color: '#9DF79C',
        icon: './assets/notification-icon.png',
      },
    ],
    [
      'expo-splash-screen',
      {
        backgroundColor: '#08120B',
        image: './assets/splash-icon.png',
        imageWidth: 220,
        resizeMode: 'contain',
      },
    ],
    'expo-secure-store',
  ],
  runtimeVersion: '0.2.0',
  updates: {
    url: `https://u.expo.dev/${easProjectId}`,
  },
  extra: {
    apiUrl,
    eas: { projectId: easProjectId },
    easProjectId,
    joinUrl,
    requiresDevelopmentBuild: true,
  },
};

export default config;
