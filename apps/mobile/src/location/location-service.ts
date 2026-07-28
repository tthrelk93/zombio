import { ApiClient, type LocationSample } from '../api';
import { SessionStore } from '../auth/session-store';
import type { LocationReading, MobilePlatformPorts } from '../platform/ports';
import { getMobilePlatformPorts } from '../platform/runtime';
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
  readonly locations?: readonly LocationReading[];
}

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

async function readPendingSamples(ports: MobilePlatformPorts): Promise<LocationSample[]> {
  const encoded = await ports.storage.getItem(PENDING_SAMPLES_KEY);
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
  location: LocationReading,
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

async function processLocations(
  ports: MobilePlatformPorts,
  apiFactory: () => ApiClient,
  locations: readonly LocationReading[],
): Promise<void> {
  const config = parseTrackingConfig(await ports.storage.getItem(TRACKING_CONFIG_KEY));
  if (!config || locations.length === 0) {
    return;
  }

  const pending = await readPendingSamples(ports);
  const isBackground = ports.lifecycle.currentState !== 'active';
  const additions = locations.map((location, index) =>
    toLocationSample(location, config.nextSequence + index, isBackground),
  );
  const updatedConfig: TrackingConfig = {
    ...config,
    nextSequence: config.nextSequence + additions.length,
  };
  const queued = [...pending, ...additions].sort((left, right) => left.sequence - right.sequence);
  await ports.storage.multiSet([
    [TRACKING_CONFIG_KEY, JSON.stringify(updatedConfig)],
    [PENDING_SAMPLES_KEY, JSON.stringify(queued)],
  ]);

  const ready = takeReadyBatch(queued);
  if (!ready) {
    return;
  }

  const currentConfig = parseTrackingConfig(await ports.storage.getItem(TRACKING_CONFIG_KEY));
  if (!currentConfig || currentConfig.roundId !== config.roundId) {
    return;
  }

  const api = apiFactory();
  await api.uploadLocationBatch(config.roundId, ready.batch);
  await ports.storage.setItem(PENDING_SAMPLES_KEY, JSON.stringify(ready.remaining));
}

export interface LocationPermissionResult {
  readonly granted: boolean;
  readonly reason: 'background' | 'foreground' | 'services' | null;
}

export class LocationController {
  private processing: Promise<void> = Promise.resolve();

  constructor(
    private readonly ports: MobilePlatformPorts = getMobilePlatformPorts(),
    private readonly apiFactory: () => ApiClient = () =>
      new ApiClient(new SessionStore(ports.secureStorage)),
  ) {
    if (!ports.tasks.isTaskDefined(LOCATION_TASK_NAME)) {
      ports.tasks.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
        if (error) {
          return;
        }
        const taskData = data as LocationTaskData | undefined;
        this.processing = this.processing
          .catch(() => undefined)
          .then(() => processLocations(this.ports, this.apiFactory, taskData?.locations ?? []));
        await this.processing;
      });
    }
  }

  async requestProgressivePermissions(): Promise<LocationPermissionResult> {
    if (!(await this.ports.location.hasServicesEnabled())) {
      return { granted: false, reason: 'services' };
    }

    if (!(await this.ports.location.requestForegroundPermission())) {
      return { granted: false, reason: 'foreground' };
    }

    if (!(await this.ports.location.isBackgroundLocationAvailable())) {
      return { granted: false, reason: 'background' };
    }
    if (!(await this.ports.location.requestBackgroundPermission())) {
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
    await this.ports.storage.multiSet([
      [TRACKING_CONFIG_KEY, JSON.stringify(config)],
      [PENDING_SAMPLES_KEY, '[]'],
    ]);

    if (!(await this.ports.location.hasStartedUpdates(LOCATION_TASK_NAME))) {
      const taskOptions = {
        accuracy: this.ports.location.highAccuracy,
        activityType: this.ports.location.otherActivityType,
        deferredUpdatesDistance: 0,
        deferredUpdatesInterval: LOCATION_BATCH_INTERVAL_MS,
        distanceInterval: 0,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        timeInterval: LOCATION_SAMPLE_INTERVAL_MS,
        ...(this.ports.operatingSystem === 'android'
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
      await this.ports.location.startUpdates(LOCATION_TASK_NAME, taskOptions);
    }
    return permission;
  }

  async stop(reason: TrackingStopReason): Promise<void> {
    await this.ports.storage.multiRemove([TRACKING_CONFIG_KEY, PENDING_SAMPLES_KEY]);
    await this.ports.storage.setItem(LAST_STOP_REASON_KEY, reason);
    if (await this.ports.location.hasStartedUpdates(LOCATION_TASK_NAME)) {
      await this.ports.location.stopUpdates(LOCATION_TASK_NAME);
    }
  }

  async isTracking(roundId?: string): Promise<boolean> {
    const config = parseTrackingConfig(await this.ports.storage.getItem(TRACKING_CONFIG_KEY));
    return config !== null && (roundId === undefined || config.roundId === roundId);
  }
}

const defaultLocationController = new LocationController();

export function getDefaultLocationController(): LocationController {
  return defaultLocationController;
}
