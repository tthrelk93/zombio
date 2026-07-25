import Constants from 'expo-constants';

const DEFAULT_API_URL = 'https://api.zombio.test:8443/api/v1';

function configuredApiUrl(): string {
  const extra = Constants.expoConfig?.extra;
  if (extra && typeof extra.apiUrl === 'string') {
    return extra.apiUrl;
  }
  return DEFAULT_API_URL;
}

export function resolveApiUrl(path: string, baseUrl = configuredApiUrl()): string {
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

