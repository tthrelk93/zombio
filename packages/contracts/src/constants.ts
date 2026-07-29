export const API_VERSION = 1 as const;
export const API_BASE_PATH = '/api/v1' as const;
export const WEBSOCKET_PATH = '/api/v1/ws' as const;

export const UNITS = {
  distance: 'meters',
  duration: 'milliseconds',
  speed: 'meters_per_second',
  timestamp: 'rfc3339_utc',
} as const;

export const GAME_RULES = {
  infectionRadiusMeters: 9.144,
  reversalWindowMs: 60_000,
  immunityDurationMs: 30 * 60_000,
  incubationDurationMs: 60 * 60_000,
  proximityEvidenceMaxAgeMs: 30_000,
  locationSampleMaxAgeMs: 30_000,
  maximumAcceptedHorizontalAccuracyMeters: 9.144,
  reversalAvailability: 'unlimited_during_window',
  immunityBeginsAt: 'reversal_accepted_at',
  incubationBeginsAt: 'infection_confirmed_at',
  deadlineAuthority: 'server_clock',
  simultaneousCommandOrder: 'round_event_revision',
  disconnectedParticipantBehavior: 'remains_active',
  initialZombieSelection: 'seeded_server_random',
  minimumEligibleParticipants: 3,
  finalStandDurationMs: 30 * 60_000,
  maximumRoundDurationMs: 8 * 60 * 60_000,
} as const;

export const RETENTION = {
  rawLocationRedisTtlMs: 2 * 60_000,
  proximityTokenRedisTtlMs: 2 * 60_000,
  websocketResumeRedisTtlMs: 90_000,
  idempotencyRecordMs: 24 * 60 * 60_000,
  refreshSessionMs: 30 * 24 * 60 * 60_000,
  pushDeliveryRecordMs: 30 * 24 * 60 * 60_000,
  roundEventMs: 400 * 24 * 60 * 60_000,
  securityAuditMs: 30 * 24 * 60 * 60_000,
  securityAuditContent: 'redacted_metadata_only',
  abuseReportMs: 2 * 365 * 24 * 60 * 60_000,
  deletionVerificationMs: 30 * 60_000,
  adminElevationMs: 15 * 60_000,
  completedDeletionReceiptMs: 30 * 24 * 60 * 60_000,
} as const;

export const OFFICE_PILOT = {
  maximumTesters: 25,
  invitationOnly: true,
  region: 'us-oregon',
  audience: 'adult-workplace-pilot',
} as const;

export const SERVICE_PORTS = {
  api: 3000,
  admin: 5173,
  metro: 8081,
  postgres: 5432,
  publicHttps: 8443,
  redis: 6379,
} as const;

export const LOCATION_PRIVACY_BOUNDARY = {
  durableStore: 'none',
  transientStore: 'redis',
  logs: 'forbidden',
  adminApi: 'forbidden',
  pushPayloads: 'forbidden',
  durableAudits: 'forbidden',
} as const;
