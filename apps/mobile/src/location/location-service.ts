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

const LAST_STOP_REASON_KEY = 'zombio.location.last-stop.v1';

export type TrackingStopReason =
  | 'app-restarted'
  | 'blocked'
  | 'consent-withdrawn'
  | 'deletion'
  | 'forfeit'
  | 'logout'
  | 'manual'
  | 'permission-denied'
  | 'round-ended';

interface ActiveTrackingSession {
  readonly roundId: string;
  nextSequence: number;
  pending: LocationSample[];
}

interface LocationTaskData {
  readonly locations?: readonly LocationReading[];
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

export interface LocationPermissionResult {
  readonly granted: boolean;
  readonly reason: 'background' | 'foreground' | 'services' | null;
}

export class LocationController {
  private activeSession: ActiveTrackingSession | null = null;
  private processing: Promise<void> = Promise.resolve();

  constructor(
    private readonly ports: MobilePlatformPorts = getMobilePlatformPorts(),
    private readonly apiFactory: () => ApiClient = () =>
      new ApiClient(new SessionStore(ports.secureStorage)),
  ) {
    if (!ports.tasks.isTaskDefined(LOCATION_TASK_NAME)) {
      ports.tasks.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
        if (error) {
          this.dropPendingSamples();
          return;
        }
        const taskData = data as LocationTaskData | undefined;
        this.processing = this.processing
          .catch(() => undefined)
          .then(() => this.processLocations(taskData?.locations ?? []));
        await this.processing;
      });
    }
  }

  private async processLocations(locations: readonly LocationReading[]): Promise<void> {
    const session = this.activeSession;
    if (!session || locations.length === 0) {
      return;
    }

    const isBackground = this.ports.lifecycle.currentState !== 'active';
    const additions = locations.map((location, index) =>
      toLocationSample(location, session.nextSequence + index, isBackground),
    );
    session.nextSequence += additions.length;
    session.pending.push(...additions);

    let ready = takeReadyBatch(session.pending);
    while (ready && this.activeSession === session) {
      // Remove the batch before upload. A failed request drops raw coordinates instead of
      // retaining or persisting a retry queue.
      session.pending = [...ready.remaining];
      try {
        await this.apiFactory().uploadLocationBatch(session.roundId, ready.batch);
      } catch {
        // The server will receive a later fresh batch if tracking remains active.
      }
      ready = takeReadyBatch(session.pending);
    }
  }

  private dropPendingSamples(): void {
    if (this.activeSession) {
      this.activeSession.pending = [];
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

    if (await this.ports.location.hasStartedUpdates(LOCATION_TASK_NAME)) {
      await this.ports.location.stopUpdates(LOCATION_TASK_NAME);
    }

    const session: ActiveTrackingSession = { nextSequence: 0, pending: [], roundId };
    this.activeSession = session;
    try {
      await this.ports.location.startUpdates(LOCATION_TASK_NAME, {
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
                notificationBody:
                  'Location is used only while you explicitly track an active round.',
                notificationColor: '#9DF79C',
                notificationTitle: 'ZombIO tracking active',
              },
            }
          : {}),
      });
      return permission;
    } catch (error) {
      if (this.activeSession === session) {
        this.activeSession = null;
      }
      throw error;
    }
  }

  async ensureInactiveAfterColdStart(): Promise<void> {
    this.activeSession = null;
    if (await this.ports.location.hasStartedUpdates(LOCATION_TASK_NAME)) {
      await this.ports.location.stopUpdates(LOCATION_TASK_NAME);
    }
    await this.ports.storage.setItem(LAST_STOP_REASON_KEY, 'app-restarted');
  }

  async stop(reason: TrackingStopReason): Promise<void> {
    this.activeSession = null;
    await this.ports.storage.setItem(LAST_STOP_REASON_KEY, reason);
    if (await this.ports.location.hasStartedUpdates(LOCATION_TASK_NAME)) {
      await this.ports.location.stopUpdates(LOCATION_TASK_NAME);
    }
  }

  async isTracking(roundId?: string): Promise<boolean> {
    const session = this.activeSession;
    return session !== null && (roundId === undefined || session.roundId === roundId);
  }

  pendingSampleCount(): number {
    return this.activeSession?.pending.length ?? 0;
  }
}

let defaultLocationController: LocationController | null =
  process.env.NODE_ENV === 'test' ? null : new LocationController();

export function getDefaultLocationController(): LocationController {
  defaultLocationController ??= new LocationController();
  return defaultLocationController;
}
