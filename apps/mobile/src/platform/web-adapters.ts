import type {
  BackgroundTaskHandler,
  KeyValueStoragePort,
  LocationReading,
  MobilePlatformPorts,
  SecureStoragePort,
  SocketLike,
} from './ports';

export interface ZombioWebTestHarness {
  emitLocations(locations: readonly LocationReading[]): Promise<void>;
  emitNotification(data: unknown): void;
  reset(): Promise<void>;
}

declare global {
  interface Window {
    __ZOMBIO_MOBILE_TEST__?: ZombioWebTestHarness;
  }
}

function createMemoryStorage(prefix: string): KeyValueStoragePort & SecureStoragePort {
  const memory = new Map<string, string>();
  const resolveKey = (key: string) => `${prefix}${key}`;
  const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

  return {
    async getItem(key) {
      return browserStorage()?.getItem(resolveKey(key)) ?? memory.get(key) ?? null;
    },
    async setItem(key, value) {
      const storage = browserStorage();
      if (storage) {
        storage.setItem(resolveKey(key), value);
      } else {
        memory.set(key, value);
      }
    },
    async removeItem(key) {
      browserStorage()?.removeItem(resolveKey(key));
      memory.delete(key);
    },
    async multiSet(entries) {
      await Promise.all(entries.map(([key, value]) => this.setItem(key, value)));
    },
    async multiRemove(keys) {
      await Promise.all(keys.map((key) => this.removeItem(key)));
    },
  };
}

export function createWebPlatformPorts(): MobilePlatformPorts {
  const storage = createMemoryStorage('zombio.web.storage.');
  const secureStorage = createMemoryStorage('zombio.web.secure.');
  const taskHandlers = new Map<string, BackgroundTaskHandler>();
  const activeLocationTasks = new Set<string>();
  const notificationObservers = new Set<(data: unknown) => void>();
  let activeLocationTask: string | null = null;

  const ports: MobilePlatformPorts = {
    appVersion: '0.2.0-web',
    lifecycle: {
      currentState: 'active',
      observe() {
        return () => undefined;
      },
    },
    linking: {
      async getInitialUrl() {
        return typeof window === 'undefined' ? null : window.location.href;
      },
      observe(onUrl) {
        if (typeof window === 'undefined') {
          return () => undefined;
        }
        const listener = () => onUrl(window.location.href);
        window.addEventListener('hashchange', listener);
        window.addEventListener('popstate', listener);
        return () => {
          window.removeEventListener('hashchange', listener);
          window.removeEventListener('popstate', listener);
        };
      },
    },
    location: {
      highAccuracy: 'high',
      otherActivityType: 'other',
      async hasServicesEnabled() {
        return true;
      },
      async requestForegroundPermission() {
        return true;
      },
      async isBackgroundLocationAvailable() {
        return true;
      },
      async requestBackgroundPermission() {
        return true;
      },
      async hasStartedUpdates(taskName) {
        return activeLocationTasks.has(taskName);
      },
      async startUpdates(taskName) {
        activeLocationTask = taskName;
        activeLocationTasks.add(taskName);
      },
      async stopUpdates(taskName) {
        activeLocationTasks.delete(taskName);
        if (activeLocationTask === taskName) {
          activeLocationTask = null;
        }
      },
    },
    notifications: {
      isPhysicalDevice: false,
      configureForegroundPresentation() {},
      async configureAndroidChannel() {},
      async requestPermission() {
        return true;
      },
      async getExpoPushToken() {
        return 'ExpoPushToken[zombio-playwright-web-token]';
      },
      observeData(onData) {
        notificationObservers.add(onData);
        return () => notificationObservers.delete(onData);
      },
    },
    operatingSystem: 'web',
    secureStorage,
    socketTransport: {
      openReadyState: 1,
      open({ protocols, url }) {
        return new WebSocket(url, [...protocols]) as unknown as SocketLike;
      },
    },
    storage,
    tasks: {
      isTaskDefined: (taskName) => taskHandlers.has(taskName),
      defineTask(taskName, handler) {
        taskHandlers.set(taskName, handler);
      },
    },
  };

  if (typeof window !== 'undefined') {
    window.__ZOMBIO_MOBILE_TEST__ = {
      async emitLocations(locations) {
        if (!activeLocationTask) {
          return;
        }
        await taskHandlers.get(activeLocationTask)?.({ data: { locations } });
      },
      emitNotification(data) {
        for (const observer of notificationObservers) {
          observer(data);
        }
      },
      async reset() {
        if (activeLocationTask) {
          activeLocationTasks.delete(activeLocationTask);
          activeLocationTask = null;
        }
        notificationObservers.clear();
        const keys = Object.keys(window.localStorage).filter((key) => key.startsWith('zombio.'));
        for (const key of keys) {
          window.localStorage.removeItem(key);
        }
      },
    };
  }

  return ports;
}
