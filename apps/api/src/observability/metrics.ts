import { timingSafeEqual } from 'node:crypto';

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Counter, Histogram, Registry } from 'prom-client';

const METHODS = new Set(['DELETE', 'GET', 'OPTIONS', 'PATCH', 'POST', 'PUT']);
const ROUTE_GROUPS = [
  'accounts',
  'admin',
  'auth',
  'game',
  'health',
  'location',
  'metrics',
  'rounds',
  'safety',
  'simulation',
  'websocket',
] as const;

export type RouteGroup = (typeof ROUTE_GROUPS)[number] | 'other';

export function routeGroup(path: string): RouteGroup {
  if (path === '/health') return 'health';
  if (path === '/internal/metrics') return 'metrics';
  if (path.includes('/ws')) return 'websocket';
  for (const group of ROUTE_GROUPS) {
    if (path.includes(`/${group}`)) return group;
  }
  if (path.includes('/location') || path.includes('/nearby')) return 'location';
  if (path.includes('/report') || path.includes('/block')) return 'safety';
  return 'other';
}

function methodLabel(method: string): string {
  return METHODS.has(method) ? method : 'OTHER';
}

function statusClass(statusCode: number): string {
  const value = Math.floor(statusCode / 100);
  return value >= 1 && value <= 5 ? `${value}xx` : 'other';
}

function authorized(header: string | undefined, token: string): boolean {
  if (header === undefined || !header.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export interface ApiMetrics {
  readonly registry: Registry;
  observe(request: FastifyRequest, statusCode: number, elapsedSeconds: number): void;
}

export function createApiMetrics(): ApiMetrics {
  const registry = new Registry();
  const requests = new Counter({
    name: 'zombio_http_requests_total',
    help: 'Completed API requests by fixed route group and status class.',
    labelNames: ['method', 'route_group', 'status_class'] as const,
    registers: [registry],
  });
  const duration = new Histogram({
    name: 'zombio_http_request_duration_seconds',
    help: 'API request duration by fixed route group.',
    labelNames: ['method', 'route_group'] as const,
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [registry],
  });

  return {
    registry,
    observe(request, statusCode, elapsedSeconds) {
      const path = request.routeOptions.url ?? '';
      const method = methodLabel(request.method);
      const group = routeGroup(path);
      requests.inc({ method, route_group: group, status_class: statusClass(statusCode) });
      duration.observe({ method, route_group: group }, elapsedSeconds);
    },
  };
}

export function installApiMetrics(
  app: FastifyInstance,
  metrics: ApiMetrics,
  bearerToken: string,
): void {
  if (bearerToken.length < 32)
    throw new Error('ZOMBIO_METRICS_BEARER_TOKEN must be at least 32 bytes');

  const startedAt = new WeakMap<FastifyRequest, bigint>();
  app.addHook('onRequest', (request, _reply, done) => {
    startedAt.set(request, process.hrtime.bigint());
    done();
  });
  app.addHook('onResponse', (request, reply, done) => {
    const value = startedAt.get(request) ?? process.hrtime.bigint();
    startedAt.delete(request);
    metrics.observe(request, reply.statusCode, Number(process.hrtime.bigint() - value) / 1e9);
    done();
  });

  app.get('/internal/metrics', async (request, reply) => {
    if (!authorized(request.headers.authorization, bearerToken)) {
      return reply.code(404).send({ error: { code: 'RESOURCE_NOT_FOUND', message: 'Not found' } });
    }
    return reply.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  });
}
