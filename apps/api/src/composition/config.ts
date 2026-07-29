import { createHash } from 'node:crypto';

import { SERVICE_PORTS } from '@zombio/contracts';

export interface PublicRuntimeConfig {
  readonly adminBaseUrl: string;
  readonly apiBaseUrl: string;
  readonly environment: 'development' | 'staging' | 'pilot';
  readonly minimumSupportedAppVersion: string;
  readonly publicBaseUrl: string;
}

export interface ApiCompositionConfig {
  readonly accessTokenKey: Uint8Array;
  readonly adminElevationTokenKey?: Uint8Array;
  readonly administratorAccountIds: readonly string[];
  readonly databaseUrl: string;
  readonly deletionEmail?: {
    readonly apiKey: string;
    readonly from: string;
    readonly replyTo?: string;
  };
  readonly eligibilityTokenKey: Uint8Array;
  readonly environment: 'development' | 'production';
  readonly expoPushAccessToken?: string;
  readonly host: string;
  readonly locationRedisUrl?: string;
  readonly migrationDatabaseUrl?: string;
  readonly policy: {
    readonly adultEligibilityVersion: string;
    readonly privacyVersion: string;
    readonly termsVersion: string;
  };
  readonly port: number;
  readonly pushTokenKey: Uint8Array;
  /** Legacy single-service test configuration. New deployments use both Redis URLs. */
  readonly redisUrl?: string;
  readonly runtime?: PublicRuntimeConfig;
  readonly runtimeRedisUrl?: string;
  readonly timerPollMs: number;
}

function requiredProductionValue(
  environment: ApiCompositionConfig['environment'],
  name: string,
  fallback: string,
): string {
  const value = process.env[name]?.trim();
  if (value !== undefined && value.length > 0) return value;
  if (environment === 'production') {
    throw new Error(`${name} is required in production`);
  }
  return fallback;
}

function keyMaterial(value: string): Uint8Array {
  return createHash('sha256').update(value, 'utf8').digest();
}

function optionalValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

function absoluteUrl(name: string, fallback: string): string {
  const value = optionalValue(name) ?? fallback;
  const parsed = new URL(value);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${name} must be an HTTP(S) URL`);
  }
  return parsed.toString().replace(/\/$/u, '');
}

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 65_535) {
    throw new Error(`${name} must be a positive integer no greater than 65535`);
  }
  return value;
}

export function loadApiCompositionConfig(): ApiCompositionConfig {
  const environment = process.env.NODE_ENV === 'production' ? 'production' : 'development';
  const accessTokenSecret = requiredProductionValue(
    environment,
    'ZOMBIO_ACCESS_TOKEN_SECRET',
    'zombio-development-access-token-secret',
  );
  const apiBaseUrl = absoluteUrl(
    'ZOMBIO_API_BASE_URL',
    optionalValue('RENDER_EXTERNAL_URL') ?? `http://127.0.0.1:${positiveInteger('PORT', SERVICE_PORTS.api)}`,
  );
  const publicBaseUrl = absoluteUrl('ZOMBIO_PUBLIC_BASE_URL', 'http://127.0.0.1:4173');
  const adminBaseUrl = absoluteUrl('ZOMBIO_ADMIN_BASE_URL', 'http://127.0.0.1:5173');
  const deletionEmailApiKey = optionalValue('RESEND_API_KEY');
  const deletionEmailFrom = optionalValue('ZOMBIO_DELETION_EMAIL_FROM');
  const deletionEmailReplyTo = optionalValue('ZOMBIO_DELETION_EMAIL_REPLY_TO');
  const expoPushAccessToken = optionalValue('EXPO_ACCESS_TOKEN');
  const migrationDatabaseUrl = optionalValue('ZOMBIO_MIGRATION_DATABASE_URL');
  const locationRedisUrl =
    optionalValue('ZOMBIO_LOCATION_REDIS_URL') ??
    optionalValue('REDIS_URL') ??
    'redis://127.0.0.1:6379';
  const runtimeRedisUrl =
    optionalValue('ZOMBIO_RUNTIME_REDIS_URL') ??
    optionalValue('REDIS_URL') ??
    'redis://127.0.0.1:6379';
  const runtimeEnvironment = optionalValue('ZOMBIO_RUNTIME_ENVIRONMENT');
  return {
    accessTokenKey: keyMaterial(accessTokenSecret),
    adminElevationTokenKey: keyMaterial(
      optionalValue('ZOMBIO_ADMIN_ELEVATION_SECRET') ?? `${accessTokenSecret}:admin-elevation`,
    ),
    administratorAccountIds: (process.env.ZOMBIO_ADMIN_ACCOUNT_IDS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
    databaseUrl:
      process.env.DATABASE_URL ?? 'postgresql://zombio:zombio-local-only@127.0.0.1:5432/zombio',
    ...(deletionEmailApiKey === undefined || deletionEmailFrom === undefined
      ? {}
      : {
          deletionEmail: {
            apiKey: deletionEmailApiKey,
            from: deletionEmailFrom,
            ...(deletionEmailReplyTo === undefined ? {} : { replyTo: deletionEmailReplyTo }),
          },
        }),
    eligibilityTokenKey: keyMaterial(
      requiredProductionValue(
        environment,
        'ZOMBIO_ELIGIBILITY_TOKEN_SECRET',
        'zombio-development-eligibility-token-secret',
      ),
    ),
    environment,
    ...(expoPushAccessToken === undefined || expoPushAccessToken.length === 0
      ? {}
      : { expoPushAccessToken }),
    host: process.env.HOST ?? '0.0.0.0',
    locationRedisUrl,
    ...(migrationDatabaseUrl === undefined ? {} : { migrationDatabaseUrl }),
    policy: {
      adultEligibilityVersion: process.env.ZOMBIO_ADULT_POLICY_VERSION ?? 'adult-v1',
      privacyVersion: process.env.ZOMBIO_PRIVACY_VERSION ?? '2026-01',
      termsVersion: process.env.ZOMBIO_TERMS_VERSION ?? '2026-01',
    },
    port: positiveInteger('PORT', SERVICE_PORTS.api),
    pushTokenKey: keyMaterial(
      requiredProductionValue(
        environment,
        'ZOMBIO_PUSH_TOKEN_SECRET',
        'zombio-development-push-token-secret',
      ),
    ),
    redisUrl: locationRedisUrl,
    runtime: {
      adminBaseUrl,
      apiBaseUrl,
      environment:
        runtimeEnvironment === 'staging' || runtimeEnvironment === 'pilot'
          ? runtimeEnvironment
          : environment === 'production'
            ? 'pilot'
            : 'development',
      minimumSupportedAppVersion:
        optionalValue('ZOMBIO_MINIMUM_SUPPORTED_APP_VERSION') ?? '0.1.0',
      publicBaseUrl,
    },
    runtimeRedisUrl,
    timerPollMs: positiveInteger('ZOMBIO_TIMER_POLL_MS', 250),
  };
}
