export const API_VERSION = 1 as const;
export const API_PREFIX = '/api/v1' as const;
export const WEBSOCKET_PATH = '/ws/v1' as const;

export const GAME_RULES = Object.freeze({
  proximityDistanceMeters: 9.144,
  infectionReversalWindowMs: 60_000,
  reversalImmunityDurationMs: 30 * 60_000,
  zombieIncubationDurationMs: 60 * 60_000,
  proximityGrantLifetimeMs: 15_000,
  locationSampleMaximumAgeMs: 30_000,
  locationSampleMinimumIntervalMs: 5_000,
  inactiveParticipantTimeoutMs: 15 * 60_000,
});

export const RETENTION = Object.freeze({
  preciseLocationMaximumMs: 90_000,
  preciseLocationStorage: 'transient-memory-only',
  proximityGrantMs: 15_000,
  idempotencyRecordMs: 24 * 60 * 60_000,
  notificationDeliveryMs: 30 * 24 * 60 * 60_000,
  outboxEventMs: 7 * 24 * 60 * 60_000,
  gameplayAuditMs: 180 * 24 * 60 * 60_000,
  abuseReportMs: 2 * 365 * 24 * 60 * 60_000,
});

export const PORTS = Object.freeze({
  apiInternal: 3000,
  adminInternal: 3001,
  apiTls: 8443,
  adminTls: 8444,
  postgresHost: 54_320,
  postgresContainer: 5432,
  redisHost: 63_790,
  redisContainer: 6379,
});

export const LIMITS = Object.freeze({
  handleMinimumCharacters: 3,
  handleMaximumCharacters: 24,
  displayNameMaximumCharacters: 40,
  passwordMinimumCharacters: 12,
  requestIdMaximumCharacters: 100,
  reportTextMaximumCharacters: 2_000,
  websocketMessageMaximumBytes: 16_384,
});

export const CONTRACT_INVARIANTS = Object.freeze({
  coordinatesAreNeverDurable: true,
  coordinatesAreNeverPublished: true,
  infectionDecisionsAreServerAuthoritative: true,
  durationsUseMilliseconds: true,
  distancesUseMeters: true,
  timestampsUseRfc3339Utc: true,
});
