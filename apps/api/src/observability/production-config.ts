import { isIP } from 'node:net';

export interface ProductionConnections {
  readonly databaseUrl: string;
  readonly locationRedisUrl: string;
  readonly runtimeRedisUrl: string;
}

function required(name: string, environment: NodeJS.ProcessEnv): string {
  const value = environment[name]?.trim();
  if (value === undefined || value.length === 0) throw new Error(`${name} is required`);
  return value;
}

function port(name: string, environment: NodeJS.ProcessEnv, fallback: number): number {
  const raw = environment[name]?.trim();
  if (raw === undefined || raw.length === 0) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 65_535) {
    throw new Error(`${name} must be a valid TCP port`);
  }
  return value;
}

function serviceUrl(
  scheme: 'postgresql' | 'redis',
  username: string,
  password: string,
  host: string,
  servicePort: number,
  pathname = '',
): string {
  const url = new URL(`${scheme}://invalid`);
  url.username = username;
  url.password = password;
  url.hostname = host;
  url.port = String(servicePort);
  url.pathname = pathname;
  return url.toString();
}

export function loadProductionConnections(
  environment: NodeJS.ProcessEnv = process.env,
): ProductionConnections {
  const databaseHost = required('ZOMBIO_DATABASE_HOST', environment);
  const databaseName = required('ZOMBIO_DATABASE_NAME', environment);
  const locationRedisHost = required('ZOMBIO_LOCATION_REDIS_HOST', environment);
  const runtimeRedisHost = required('ZOMBIO_RUNTIME_REDIS_HOST', environment);
  if (locationRedisHost === runtimeRedisHost) {
    throw new Error('Location and runtime Redis must be separate private services');
  }

  return {
    databaseUrl: serviceUrl(
      'postgresql',
      'zombio_app',
      required('ZOMBIO_API_DATABASE_PASSWORD', environment),
      databaseHost,
      port('ZOMBIO_DATABASE_PORT', environment, 5432),
      databaseName,
    ),
    locationRedisUrl: serviceUrl(
      'redis',
      'zombio',
      required('ZOMBIO_LOCATION_REDIS_PASSWORD', environment),
      locationRedisHost,
      6379,
    ),
    runtimeRedisUrl: serviceUrl(
      'redis',
      'zombio',
      required('ZOMBIO_RUNTIME_REDIS_PASSWORD', environment),
      runtimeRedisHost,
      6379,
    ),
  };
}

export function parseAllowedOrigins(raw: string | undefined): ReadonlySet<string> {
  const values = (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (values.length === 0) throw new Error('ZOMBIO_CORS_ALLOWED_ORIGINS is required');

  const origins = new Set<string>();
  for (const value of values) {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.origin !== value ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      throw new Error('CORS origins must be exact HTTPS origins');
    }
    origins.add(url.origin);
  }
  return origins;
}

function validProxyAddress(value: string): boolean {
  const [address, prefix] = value.split('/');
  const family = address === undefined ? 0 : isIP(address);
  if (family === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/u.test(prefix)) return false;
  const bits = Number(prefix);
  return family === 4 ? bits >= 0 && bits <= 32 : bits >= 0 && bits <= 128;
}

export function parseTrustedProxies(raw: string | undefined): readonly string[] {
  const values = (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (values.length === 0 || values.some((value) => !validProxyAddress(value))) {
    throw new Error('ZOMBIO_TRUSTED_PROXY_ADDRESSES must contain IP addresses or CIDR ranges');
  }
  return [...new Set(values)];
}

export function originIsAllowed(origin: string | undefined, allowed: ReadonlySet<string>): boolean {
  if (origin === undefined) return true;
  try {
    return allowed.has(new URL(origin).origin) && new URL(origin).origin === origin;
  } catch {
    return false;
  }
}
