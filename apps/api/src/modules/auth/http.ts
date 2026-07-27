import type { FastifyReply, FastifyRequest } from 'fastify';

import { asApiModuleError } from './errors';

export function bearerToken(request: FastifyRequest): string {
  const authorization = request.headers.authorization;
  if (authorization === undefined || !authorization.startsWith('Bearer ')) {
    return '';
  }
  return authorization.slice('Bearer '.length).trim();
}

export function sendApiModuleError(
  error: unknown,
  reply: FastifyReply,
  requestId: string,
): FastifyReply {
  const moduleError = asApiModuleError(error);
  return reply.status(moduleError.statusCode).send({
    error: {
      code: moduleError.code,
      message: moduleError.message,
      requestId,
      retryable: moduleError.retryable,
      ...(moduleError.details === undefined ? {} : { details: moduleError.details }),
    },
  });
}
