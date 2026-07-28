import Constants from 'expo-constants';
import {
  PublicRuntimeConfigurationSchema,
  type PublicRuntimeConfiguration,
} from '@zombio/contracts';

const DEFAULT_API_URL = 'https://api.zombio.app/api/v1';
const DEFAULT_EAS_PROJECT_ID = '32acb91f-49b5-4f50-b6d8-dcc82bbf271a';
const DEFAULT_JOIN_URL = 'https://www.zombio.app/join';

let activeRuntimeConfiguration: PublicRuntimeConfiguration | null = null;

export function configuredApiUrl(): string {
  const extra = Constants.expoConfig?.extra;
  if (extra && typeof extra.apiUrl === 'string') {
    return extra.apiUrl;
  }
  return DEFAULT_API_URL;
}

export function configuredEasProjectId(): string {
  const extra = Constants.expoConfig?.extra;
  if (extra && typeof extra.easProjectId === 'string' && extra.easProjectId.length > 0) {
    return extra.easProjectId;
  }
  return DEFAULT_EAS_PROJECT_ID;
}

export function configuredJoinUrl(): string {
  const extra = Constants.expoConfig?.extra;
  if (extra && typeof extra.joinUrl === 'string') {
    return extra.joinUrl;
  }
  return DEFAULT_JOIN_URL;
}

export function applyRuntimeConfiguration(input: unknown): PublicRuntimeConfiguration {
  const configuration = PublicRuntimeConfigurationSchema.parse(input);
  activeRuntimeConfiguration = configuration;
  return configuration;
}

export function currentRuntimeConfiguration(): PublicRuntimeConfiguration | null {
  return activeRuntimeConfiguration;
}

export function resetRuntimeConfigurationForTests(): void {
  activeRuntimeConfiguration = null;
}

function versionParts(version: string): readonly number[] | null {
  const core = version.trim().split(/[+-]/u, 1)[0];
  if (!core || !/^\d+(?:\.\d+)*$/u.test(core)) {
    return null;
  }
  return core.split('.').map(Number);
}

export function isAppVersionSupported(current: string, minimum: string): boolean {
  const currentParts = versionParts(current);
  const minimumParts = versionParts(minimum);
  if (!currentParts || !minimumParts) {
    return current === minimum;
  }
  const length = Math.max(currentParts.length, minimumParts.length);
  for (let index = 0; index < length; index += 1) {
    const currentPart = currentParts[index] ?? 0;
    const minimumPart = minimumParts[index] ?? 0;
    if (currentPart !== minimumPart) {
      return currentPart > minimumPart;
    }
  }
  return true;
}

export function isTrustedJoinUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'zombio:') {
      return true;
    }
    const expected = new URL(activeRuntimeConfiguration?.joinUrl ?? configuredJoinUrl());
    return url.origin === expected.origin && url.pathname.startsWith(expected.pathname);
  } catch {
    return false;
  }
}

export function resolveApiUrl(
  path: string,
  baseUrl = activeRuntimeConfiguration?.apiBaseUrl ?? configuredApiUrl(),
): string {
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  if (normalizedBase.endsWith('/api/v1') && normalizedPath.startsWith('/api/v1/')) {
    return `${normalizedBase}${normalizedPath.slice('/api/v1'.length)}`;
  }

  return `${normalizedBase}${normalizedPath}`;
}

export function resolveWebSocketUrl(baseUrl = configuredApiUrl()): string {
  const url = new URL(resolveApiUrl('/api/v1/ws', baseUrl));
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}
