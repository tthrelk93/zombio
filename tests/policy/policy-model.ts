export const POLICY_RETENTION = {
  coordinateTtlCeilingMs: 5 * 60_000,
  redactedSecurityAuditMs: 30 * 24 * 60 * 60_000,
} as const;

export const STOP_TRACKING_TRIGGERS = [
  'stop_requested',
  'round_left',
  'round_completed',
  'round_canceled',
  'signed_out',
  'consent_withdrawn',
  'permission_revoked',
  'deletion_requested',
  'account_suspended',
  'lease_expired',
  'task_terminated',
  'tracking_error',
] as const;

export type StopTrackingTrigger = (typeof STOP_TRACKING_TRIGGERS)[number];

export interface TrackingPolicyState {
  readonly state: 'stopped' | 'active';
  readonly backgroundTaskRegistered: boolean;
  readonly queuedSampleCount: number;
  readonly serverAcceptsSamples: boolean;
  readonly transientCoordinatePresent: boolean;
  readonly proximityTokenValid: boolean;
}

export const ACTIVE_TRACKING_STATE: TrackingPolicyState = {
  state: 'active',
  backgroundTaskRegistered: true,
  queuedSampleCount: 1,
  serverAcceptsSamples: true,
  transientCoordinatePresent: true,
  proximityTokenValid: true,
};

export function applyStopTrackingPolicy(
  _state: TrackingPolicyState,
  _trigger: StopTrackingTrigger,
): TrackingPolicyState {
  return {
    state: 'stopped',
    backgroundTaskRegistered: false,
    queuedSampleCount: 0,
    serverAcceptsSamples: false,
    transientCoordinatePresent: false,
    proximityTokenValid: false,
  };
}

const REDACTED = '[REDACTED]';
const SENSITIVE_KEY =
  /(latitude|longitude|coordinates?|geohash|precise.?location|location.?sample|password|authorization|cookie|session|refresh.?token|access.?token|push.?token|email|report.?text|description)/i;

export function redactForLog(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactForLog);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        SENSITIVE_KEY.test(key) ? REDACTED : redactForLog(nested),
      ]),
    );
  }

  return value;
}
