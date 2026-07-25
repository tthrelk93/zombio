import { ApiErrorSchema, type ErrorCode } from '@zombio/contracts';

export class PlayerClientError extends Error {
  readonly code: ErrorCode | 'NETWORK' | 'INVALID_RESPONSE' | 'UNKNOWN';
  readonly retryable: boolean;

  constructor(
    publicMessage: string,
    options: {
      code: ErrorCode | 'NETWORK' | 'INVALID_RESPONSE' | 'UNKNOWN';
      retryable?: boolean;
    },
  ) {
    super(publicMessage);
    this.name = 'PlayerClientError';
    this.code = options.code;
    this.retryable = options.retryable ?? false;
  }
}

const PUBLIC_MESSAGES: Partial<Record<ErrorCode, string>> = {
  AUTH_INVALID_CREDENTIALS: 'The email or password was not accepted.',
  AUTH_REQUIRED: 'Your session ended. Sign in again.',
  AUTH_TOKEN_EXPIRED: 'Your session ended. Sign in again.',
  ACCOUNT_DISABLED: 'This account is not available.',
  CONSENT_REQUIRED: 'Location consent is required before joining a round.',
  DEVICE_NOT_REGISTERED: 'Enable game alerts and try again.',
  LOCATION_PERMISSION_REQUIRED: 'Location permission is required while you participate.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  ROUND_NOT_ACTIVE: 'This round is not active.',
  ROUND_NOT_JOINABLE: 'This round cannot be joined.',
  UNSAFE_CLIENT_VERSION: 'Update ZombIO before continuing.',
  VALIDATION_FAILED: 'Check the entered information and try again.',
};

const PRIVATE_GAMEPLAY_CODES = new Set<ErrorCode>([
  'ATTACKER_NOT_ELIGIBLE',
  'INFECTION_ALREADY_RESOLVED',
  'PARTICIPANT_ALREADY_INFECTED',
  'PARTICIPANT_NOT_FOUND',
  'PROXIMITY_EVIDENCE_EXPIRED',
  'REVERSAL_WINDOW_CLOSED',
  'TARGET_IMMUNE',
  'TARGET_NOT_NEARBY',
]);

export function toPlayerClientError(value: unknown, status?: number): PlayerClientError {
  if (value instanceof PlayerClientError) {
    return value;
  }

  const parsed = ApiErrorSchema.safeParse(value);
  if (parsed.success) {
    const { code, retryable } = parsed.data.error;
    const publicMessage = PRIVATE_GAMEPLAY_CODES.has(code)
      ? 'That action is not available now.'
      : (PUBLIC_MESSAGES[code] ?? 'The request could not be completed.');
    return new PlayerClientError(publicMessage, { code, retryable });
  }

  if (status !== undefined) {
    return new PlayerClientError('The request could not be completed.', {
      code: status >= 500 ? 'NETWORK' : 'UNKNOWN',
      retryable: status >= 500,
    });
  }

  return new PlayerClientError('Check your connection and try again.', {
    code: 'NETWORK',
    retryable: true,
  });
}

export function publicErrorMessage(value: unknown): string {
  if (value instanceof PlayerClientError) {
    return value.message;
  }
  return 'Something went wrong. Try again.';
}

