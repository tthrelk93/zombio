import { z } from 'zod';

export const ERROR_CODES = [
  'AUTH_REQUIRED',
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_TOKEN_EXPIRED',
  'ACCOUNT_DISABLED',
  'ADULT_ELIGIBILITY_REQUIRED',
  'CONSENT_REQUIRED',
  'LOCATION_CONSENT_REQUIRED',
  'INVITE_EXHAUSTED',
  'INVITE_REVOKED',
  'ADMIN_ELEVATION_REQUIRED',
  'PASSKEY_VERIFICATION_FAILED',
  'VALIDATION_FAILED',
  'RESOURCE_NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'IDEMPOTENCY_CONFLICT',
  'ROUND_NOT_JOINABLE',
  'ROUND_NOT_ACTIVE',
  'ROUND_FORFEITED',
  'PARTICIPANT_NOT_FOUND',
  'PARTICIPANT_ALREADY_INFECTED',
  'ATTACKER_NOT_ELIGIBLE',
  'TARGET_IMMUNE',
  'TARGET_NOT_NEARBY',
  'PROXIMITY_EVIDENCE_EXPIRED',
  'INFECTION_ALREADY_RESOLVED',
  'REVERSAL_WINDOW_CLOSED',
  'LOCATION_PERMISSION_REQUIRED',
  'LOCATION_SAMPLE_STALE',
  'LOCATION_ACCURACY_INSUFFICIENT',
  'DEVICE_NOT_REGISTERED',
  'SAFETY_BLOCKED',
  'UNSAFE_CLIENT_VERSION',
  'INTERNAL_ERROR',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string().min(1).max(500),
    requestId: z.string().min(1).max(128),
    retryable: z.boolean(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
