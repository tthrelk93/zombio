import { createHash } from 'node:crypto';

import { SERVICE_PORTS } from '@zombio/contracts';

export interface ApiCompositionConfig {
  readonly accessTokenKey: Uint8Array;
  readonly administratorAccountIds: readonly string[];
  readonly databaseUrl: string;
  readonly eligibilityTokenKey: Uint8Array;
  readonly environment: 'development' | 'production';
  readonly expoPushAccessToken?: string;
  readonly host: string;
  readonly policy: {
    readonly adultEligibilityVersion: string;
    readonly privacyVersion: string;
    readonly termsVersion: string;
  };
  readonly port: number;
  readonly pushTokenKey: Uint8Array;
  readonly redisUrl: string;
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
  const expoPushAccessToken = process.env.EXPO_ACCESS_TOKEN?.trim();
  return {
    accessTokenKey: keyMaterial(
      requiredProductionValue(
        environment,
        'ZOMBIO_ACCESS_TOKEN_SECRET',
        'zombio-development-access-token-secret',
      ),
    ),
    administratorAccountIds: (process.env.ZOMBIO_ADMIN_ACCOUNT_IDS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
    databaseUrl:
      process.env.DATABASE_URL ?? 'postgresql://zombio:zombio-local-only@127.0.0.1:5432/zombio',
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
    redisUrl: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    timerPollMs: positiveInteger('ZOMBIO_TIMER_POLL_MS', 250),
  };
}
