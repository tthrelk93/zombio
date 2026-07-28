import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';

import { createApiMetrics, routeGroup } from '../../../../apps/api/src/observability/metrics';
import { writeApiRequestLog } from '../../../../apps/api/src/observability/structured-log';

describe('production observability', () => {
  it('uses fixed route groups and metric labels', async () => {
    const metrics = createApiMetrics();
    metrics.observe(
      {
        method: 'POST',
        routeOptions: { url: '/api/v1/rounds/:roundId/location' },
      } as FastifyRequest,
      201,
      0.05,
    );
    const output = await metrics.registry.metrics();
    expect(routeGroup('/api/v1/rounds/:roundId/location')).toBe('location');
    expect(output).toContain('route_group="location"');
    expect(output).not.toContain('roundId');
  });

  it('serializes only the request allowlist', () => {
    const values: string[] = [];
    writeApiRequestLog(
      { method: 'GET', outcome: 'success', routeGroup: 'health', statusClass: '2xx' },
      { write: (value) => values.push(value) },
    );
    expect(JSON.parse(values[0] ?? '{}')).toEqual({
      schemaVersion: 1,
      component: 'api',
      event: 'api.request.completed',
      method: 'GET',
      outcome: 'success',
      routeGroup: 'health',
      statusClass: '2xx',
    });
  });
});
