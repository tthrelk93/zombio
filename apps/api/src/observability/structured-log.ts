import type { OperationalEventSink } from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';

import { routeGroup, type RouteGroup } from './metrics';

export interface ApiRequestLog {
  readonly method: 'DELETE' | 'GET' | 'OPTIONS' | 'PATCH' | 'POST' | 'PUT' | 'OTHER';
  readonly outcome: 'client_error' | 'server_error' | 'success';
  readonly routeGroup: RouteGroup;
  readonly statusClass: '2xx' | '3xx' | '4xx' | '5xx' | 'other';
}

export function writeApiRequestLog(
  event: ApiRequestLog,
  sink: OperationalEventSink = process.stdout,
): void {
  sink.write(
    `${JSON.stringify({
      schemaVersion: 1,
      component: 'api',
      event: 'api.request.completed',
      method: event.method,
      outcome: event.outcome,
      routeGroup: event.routeGroup,
      statusClass: event.statusClass,
    })}\n`,
  );
}

export function installApiRequestLogging(app: FastifyInstance): void {
  app.addHook('onResponse', (request, reply, done) => {
    const knownMethod = ['DELETE', 'GET', 'OPTIONS', 'PATCH', 'POST', 'PUT'].includes(
      request.method,
    );
    const method = knownMethod ? (request.method as ApiRequestLog['method']) : 'OTHER';
    const status = Math.floor(reply.statusCode / 100);
    const statusClass =
      status >= 2 && status <= 5 ? (`${status}xx` as ApiRequestLog['statusClass']) : 'other';
    const outcome = status >= 5 ? 'server_error' : status >= 4 ? 'client_error' : 'success';
    writeApiRequestLog({
      method,
      outcome,
      routeGroup: routeGroup(request.routeOptions.url ?? ''),
      statusClass,
    });
    done();
  });
}
