export type MobileOperatingSystem = 'android' | 'ios' | 'web';

export interface KeyValueStoragePort {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiSet(entries: readonly (readonly [string, string])[]): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

export interface SecureStoragePort {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface LocationCoordinates {
  readonly accuracy: number | null;
  readonly latitude: number;
  readonly longitude: number;
  readonly speed: number | null;
}

export interface LocationReading {
  readonly coords: LocationCoordinates;
  readonly timestamp: number;
}

export interface LocationTaskOptions {
  readonly accuracy: unknown;
  readonly activityType: unknown;
  readonly deferredUpdatesDistance: number;
  readonly deferredUpdatesInterval: number;
  readonly distanceInterval: number;
  readonly foregroundService?: {
    readonly killServiceOnDestroy: boolean;
    readonly notificationBody: string;
    readonly notificationColor: string;
    readonly notificationTitle: string;
  };
  readonly pausesUpdatesAutomatically: boolean;
  readonly showsBackgroundLocationIndicator: boolean;
  readonly timeInterval: number;
}

export interface LocationPort {
  readonly highAccuracy: unknown;
  readonly otherActivityType: unknown;
  hasServicesEnabled(): Promise<boolean>;
  requestForegroundPermission(): Promise<boolean>;
  isBackgroundLocationAvailable(): Promise<boolean>;
  requestBackgroundPermission(): Promise<boolean>;
  hasStartedUpdates(taskName: string): Promise<boolean>;
  startUpdates(taskName: string, options: LocationTaskOptions): Promise<void>;
  stopUpdates(taskName: string): Promise<void>;
}

export interface BackgroundTaskInvocation {
  readonly data?: unknown;
  readonly error?: unknown;
}

export type BackgroundTaskHandler = (invocation: BackgroundTaskInvocation) => Promise<void>;

export interface BackgroundTaskPort {
  isTaskDefined(taskName: string): boolean;
  defineTask(taskName: string, handler: BackgroundTaskHandler): void;
}

export interface LifecyclePort {
  readonly currentState: string;
  observe(onChange: (state: string) => void): () => void;
}

export interface LinkingPort {
  getInitialUrl(): Promise<string | null>;
  observe(onUrl: (url: string) => void): () => void;
}

export interface NotificationPort {
  readonly isPhysicalDevice: boolean;
  configureForegroundPresentation(): void;
  configureAndroidChannel(): Promise<void>;
  requestPermission(): Promise<boolean>;
  getExpoPushToken(projectId: string): Promise<string>;
  observeData(onData: (data: unknown) => void): () => void;
}

export interface SocketLike {
  readonly readyState: number;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onopen: (() => void) | null;
  close(code?: number, reason?: string): void;
  send(data: string): void;
}

export interface OpenSocketOptions {
  readonly accessToken: string;
  readonly protocols: readonly string[];
  readonly resumeToken: string | null;
  readonly url: string;
}

export interface WebSocketTransportPort {
  readonly openReadyState: number;
  open(options: OpenSocketOptions): SocketLike;
}

export interface MobilePlatformPorts {
  readonly appVersion: string;
  readonly lifecycle: LifecyclePort;
  readonly linking: LinkingPort;
  readonly location: LocationPort;
  readonly notifications: NotificationPort;
  readonly operatingSystem: MobileOperatingSystem;
  readonly secureStorage: SecureStoragePort;
  readonly socketTransport: WebSocketTransportPort;
  readonly storage: KeyValueStoragePort;
  readonly tasks: BackgroundTaskPort;
}
