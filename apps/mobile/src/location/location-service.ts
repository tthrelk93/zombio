import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';

import { ApiClient, type LocationSample } from '../api';
import { SessionStore } from '../auth/session-store';
import {
  LOCATION_BATCH_INTERVAL_MS,
  LOCATION_SAMPLE_INTERVAL_MS,
  takeReadyBatch,
} from './location-batch';

export const LOCATION_TASK_NAME = 'zombio-active-round-location-v1';

const TRACKING_CONFIG_KEY = 'zombio.location.tracking.v1';
const PENDING_SAMPLES_KEY = 'zombio.location.pending.v1';
const LAST_STOP_REASON_KEY = 'zombio.location.last-stop.v1';

export type TrackingStopReason =
  | 'blocked'
  | 'consent-withdrawn'
  | 'deletion'
  | 'forfeit'
  | 'logout'
  | 'permission-denied'
  | 'round-ended';

interface TrackingConfig {
  readonly consent: true;
  readonly nextSequence: number;
  readonly roundId: string;
}

interface LocationTaskData {
  readonly locations?: readonly Location.LocationObject[];
}

let processing: Promise<void> = Promise.resolve();

function parseTrackingConfig(value: string | null): TrackingConfig | null {
  if (!value) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'consent' in parsed &&
      parsed.consent === true &&
      'roundId' in parsed &&
      typeof parsed.roundId === 'string' &&
      'nextSequence' in parsed &&
      typeof parsed.nextSequence === 'number'
    ) {
      return parsed as TrackingConfig;
    }
  } catch {
    return null;
  }
  return null;
}

async function readPendingSamples(): Promise<LocationSample[]> {
  const encoded = await AsyncStorage.getItem(PENDING_SAMPLES_KEY);
  if (!encoded) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(encoded);
    return Array.isArray(parsed) ? (parsed as LocationSample[]) : [];
  } catch {
    return [];
  }
}

export function toLocationSample(
  location: Location.LocationObject,
  sequence: number,
  isBackground: boolean,
): LocationSample {
  const speed = location.coords.speed;
  return {
    capturedAt: new Date(location.timestamp).toISOString(),
    sequence,
    latitudeDegrees: location.coords.latitude,
    longitudeDegrees: location.coords.longitude,
    horizontalAccuracyMeters: Math.max(location.coords.accuracy ?? 10_000, 0.01),
    speedMetersPerSecond: speed === null || speed < 0 ? null : speed,
    isBackground,
  };
}

async function processLocations(locations: readonly Location.LocationObject[]): Promise<void> {
  const config = parseTrackingConfig(await AsyncStorage.getItem(TRACKING_CONFIG_KEY));
  if (!config || locations.length === 0) {
    return;
  }

  const pending = await readPendingSamples();
  const isBackground = AppState.currentState !== 'active';
  const additions = locations.map((location, index) =>
    toLocationSample(location, config.nextSequence + index, isBackground),
  );
  const updatedConfig: TrackingConfig = {
    ...config,
    nextSequence: config.nextSequence + additions.length,
  };
  const queued = [...pending, ...additions].sort((left, right) => left.sequence - right.sequence);
  await AsyncStorage.multiSet([
    [TRACKING_CONFIG_KEY, JSON.stringify(updatedConfig)],
    [PENDING_SAMPLES_KEY, JSON.stringify(queued)],
  ]);

  const ready = takeReadyBatch(queued);
  if (!ready) {
    return;
  }

  const currentConfig = parseTrackingConfig(await AsyncStorage.getItem(TRACKING_CONFIG_KEY));
  if (!currentConfig || currentConfig.roundId !== config.roundId) {
    return;
  }

  const api = new ApiClient(new SessionStore());
  await api.uploadLocationBatch(config.roundId, ready.batch);
  await AsyncStorage.setItem(PENDING_SAMPLES_KEY, JSON.stringify(ready.remaining));
}

if (!TaskManager.isTaskDefined(LOCATION_TASK_NAME)) {
  TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
    if (error) {
      return;
    }
    const taskData = data as LocationTaskData | undefined;
    processing = processing
      .catch(() => undefined)
      .then(() => processLocations(taskData?.locations ?? []));
    await processing;
  });
}

export interface LocationPermissionResult {
  readonly granted: boolean;
  readonly reason: 'background' | 'foreground' | 'services' | null;
}

export class LocationController {
  async requestProgressivePermissions(): Promise<LocationPermissionResult> {
    if (!(await Location.hasServicesEnabledAsync())) {
      return { granted: false, reason: 'services' };
    }

    const foreground = await Location.requestForegroundPermissionsAsync();
    if (foreground.status !== Location.PermissionStatus.GRANTED) {
      return { granted: false, reason: 'foreground' };
    }

    if (!(await Location.isBackgroundLocationAvailableAsync())) {
      return { granted: false, reason: 'background' };
    }
    const background = await Location.requestBackgroundPermissionsAsync();
    if (background.status !== Location.PermissionStatus.GRANTED) {
      return { granted: false, reason: 'background' };
    }
    return { granted: true, reason: null };
  }

  async start(roundId: string): Promise<LocationPermissionResult> {
    const permission = await this.requestProgressivePermissions();
    if (!permission.granted) {
      await this.stop('permission-denied');
      return permission;
    }

    const config: TrackingConfig = { consent: true, nextSequence: 0, roundId };
    await AsyncStorage.multiSet([
      [TRACKING_CONFIG_KEY, JSON.stringify(config)],
      [PENDING_SAMPLES_KEY, '[]'],
    ]);

    if (!(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME))) {
      const taskOptions: Location.LocationTaskOptions = {
        accuracy: Location.Accuracy.High,
        activityType: Location.ActivityType.Other,
        deferredUpdatesDistance: 0,
        deferredUpdatesInterval: LOCATION_BATCH_INTERVAL_MS,
        distanceInterval: 0,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        timeInterval: LOCATION_SAMPLE_INTERVAL_MS,
        ...(Platform.OS === 'android'
          ? {
              foregroundService: {
                killServiceOnDestroy: true,
                notificationBody: 'Location is used only while you participate in an active round.',
                notificationColor: '#9DF79C',
                notificationTitle: 'ZombIO round active',
              },
            }
          : {}),
      };
      await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, taskOptions);
    }
    return permission;
  }

  async stop(reason: TrackingStopReason): Promise<void> {
    await AsyncStorage.multiRemove([TRACKING_CONFIG_KEY, PENDING_SAMPLES_KEY]);
    await AsyncStorage.setItem(LAST_STOP_REASON_KEY, reason);
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
  }

  async isTracking(roundId?: string): Promise<boolean> {
    const config = parseTrackingConfig(await AsyncStorage.getItem(TRACKING_CONFIG_KEY));
    return config !== null && (roundId === undefined || config.roundId === roundId);
  }
}
