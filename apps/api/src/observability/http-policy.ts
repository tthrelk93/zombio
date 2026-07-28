import type { FastifyInstance } from 'fastify';

import { originIsAllowed } from './production-config';

export function installProductionHttpPolicy(
  app: FastifyInstance,
  allowedOrigins: ReadonlySet<string>,
): void {
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (originIsAllowed(origin, allowedOrigins)) return;
    reply.removeHeader('access-control-allow-origin');
    await reply.code(403).send({
      error: {
        code: 'ORIGIN_NOT_ALLOWED',
        message: 'The request origin is not allowed',
      },
    });
  });
}
