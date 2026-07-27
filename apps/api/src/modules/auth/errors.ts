import type { ErrorCode } from '@zombio/contracts';

export class ApiModuleError extends Error {
  readonly code: ErrorCode;
  readonly details: Readonly<Record<string, unknown>> | undefined;
  readonly retryable: boolean;
  readonly statusCode: number;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode: number,
    options: {
      readonly retryable?: boolean;
      readonly details?: Readonly<Record<string, unknown>>;
      readonly cause?: unknown;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ApiModuleError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export function asApiModuleError(error: unknown): ApiModuleError {
  if (error instanceof ApiModuleError) {
    return error;
  }

  return new ApiModuleError('INTERNAL_ERROR', 'The request could not be completed', 500, {
    retryable: true,
    cause: error,
  });
}
