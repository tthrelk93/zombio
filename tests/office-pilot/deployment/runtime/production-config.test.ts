import Fastify from '../../../../apps/api/node_modules/fastify/fastify.js';
import { describe, expect, it } from 'vitest';

import { installProductionHttpPolicy } from '../../../../apps/api/src/observability/http-policy';
import {
  loadProductionConnections,
  originIsAllowed,
  parseAllowedOrigins,
  parseTrustedProxies,
} from '../../../../apps/api/src/observability/production-config';
import { redisRoleForCommand } from '../../../../apps/api/src/observability/redis-router';

describe('production API configuration', () => {
  it('constructs restricted connections without exposing migration credentials', () => {
    const connections = loadProductionConnections({
      ZOMBIO_DATABASE_HOST: 'db.internal',
      ZOMBIO_DATABASE_NAME: 'zombio',
      ZOMBIO_DATABASE_PORT: '5432',
      ZOMBIO_API_DATABASE_PASSWORD: 'api password',
      ZOMBIO_LOCATION_REDIS_HOST: 'location.internal',
      ZOMBIO_LOCATION_REDIS_PASSWORD: 'location password',
      ZOMBIO_RUNTIME_REDIS_HOST: 'runtime.internal',
      ZOMBIO_RUNTIME_REDIS_PASSWORD: 'runtime password',
    });

    expect(new URL(connections.databaseUrl).username).toBe('zombio_app');
    expect(new URL(connections.locationRedisUrl).hostname).toBe('location.internal');
    expect(new URL(connections.runtimeRedisUrl).hostname).toBe('runtime.internal');
    expect(JSON.stringify(connections)).not.toContain('migration');
  });

  it('requires separate Redis services, exact HTTPS origins, and bounded proxy addresses', () => {
    expect(() =>
      loadProductionConnections({
        ZOMBIO_DATABASE_HOST: 'db.internal',
        ZOMBIO_DATABASE_NAME: 'zombio',
        ZOMBIO_API_DATABASE_PASSWORD: 'api-password',
        ZOMBIO_LOCATION_REDIS_HOST: 'same.internal',
        ZOMBIO_LOCATION_REDIS_PASSWORD: 'location-password',
        ZOMBIO_RUNTIME_REDIS_HOST: 'same.internal',
        ZOMBIO_RUNTIME_REDIS_PASSWORD: 'runtime-password',
      }),
    ).toThrow(/separate private services/u);

    const origins = parseAllowedOrigins('https://admin.example.test,https://www.example.test');
    expect(originIsAllowed('https://admin.example.test', origins)).toBe(true);
    expect(originIsAllowed('https://attacker.example.test', origins)).toBe(false);
    expect(originIsAllowed(undefined, origins)).toBe(true);
    expect(() => parseAllowedOrigins('http://admin.example.test')).toThrow(/HTTPS/u);
    expect(parseTrustedProxies('10.0.0.0/8,2001:db8::/32')).toEqual([
      '10.0.0.0/8',
      '2001:db8::/32',
    ]);
    expect(() => parseTrustedProxies('render.example.test')).toThrow(/IP addresses/u);
  });

  it('routes only allowlisted key families across the Redis boundary', () => {
    expect(redisRoleForCommand(['GET', 'zombio:location:v1:round:player'])).toBe('location');
    expect(redisRoleForCommand(['SET', 'zombio:alert-throttle:v1:scope', '1'])).toBe('location');
    expect(redisRoleForCommand(['ZADD', 'zombio:game-runtime:v1:deadlines', '1', 'value'])).toBe(
      'runtime',
    );
    expect(redisRoleForCommand(['EVAL', 'return 1', '1', 'zombio:game-runtime:v1:deadlines'])).toBe(
      'runtime',
    );
    expect(() => redisRoleForCommand(['GET', 'unknown:key'])).toThrow(/outside/u);
    expect(() =>
      redisRoleForCommand([
        'DEL',
        'zombio:location:v1:round:player',
        'zombio:game-runtime:v1:deadlines',
      ]),
    ).toThrow(/cannot cross/u);
  });

  it('rejects a browser origin outside the production allowlist', async () => {
    const app = Fastify();
    app.get('/health', async () => ({ status: 'ok' }));
    installProductionHttpPolicy(app, new Set(['https://admin.example.test']));
    const denied = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://attacker.example.test' },
    });
    const allowed = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://admin.example.test' },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    expect(allowed.statusCode).toBe(200);
    await app.close();
  });
});
