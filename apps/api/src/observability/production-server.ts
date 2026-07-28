import { pathToFileURL } from 'node:url';

import type { FastifyInstance } from 'fastify';

import { buildApi } from '../app';
import { createApiComposition, loadApiCompositionConfig } from '../composition';
import { writeApiOperationalFailure } from '../operational-events';
import { installApiShutdownHandlers } from '../server';
import { installProductionHttpPolicy } from './http-policy';
import { createApiMetrics, installApiMetrics } from './metrics';
import {
  loadProductionConnections,
  parseAllowedOrigins,
  parseTrustedProxies,
} from './production-config';
import { SplitRedisRouter } from './redis-router';
import { installApiRequestLogging } from './structured-log';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (value === undefined || value.length === 0) throw new Error(`${name} is required`);
  return value;
}

export async function buildProductionApi(): Promise<FastifyInstance> {
  if (process.env.NODE_ENV !== 'production') {
    throw new Error('The production server requires NODE_ENV=production');
  }

  const connections = loadProductionConnections();
  process.env.DATABASE_URL = connections.databaseUrl;
  process.env.ZOMBIO_RUNTIME_REDIS_URL = connections.runtimeRedisUrl;
  delete process.env.ZOMBIO_MIGRATION_DATABASE_URL;

  const allowedOrigins = parseAllowedOrigins(process.env.ZOMBIO_CORS_ALLOWED_ORIGINS);
  const trustedProxies = parseTrustedProxies(process.env.ZOMBIO_TRUSTED_PROXY_ADDRESSES);
  const redisRouter = new SplitRedisRouter(
    connections.locationRedisUrl,
    connections.runtimeRedisUrl,
  );
  process.env.REDIS_URL = await redisRouter.start();
  const compositionConfig = loadApiCompositionConfig();
  let composition;
  try {
    composition = await createApiComposition(compositionConfig, { runMigrations: false });
  } catch (error) {
    await redisRouter.close();
    throw error;
  }
  const app = await buildApi({
    composition,
    fastify: { logger: false, trustProxy: [...trustedProxies] },
  });
  app.addHook('onClose', async () => {
    await composition.close();
    await redisRouter.close();
  });
  installProductionHttpPolicy(app, allowedOrigins);
  installApiMetrics(app, createApiMetrics(), required('ZOMBIO_METRICS_BEARER_TOKEN'));
  installApiRequestLogging(app);
  return app;
}

export async function startProductionApi(): Promise<FastifyInstance> {
  const app = await buildProductionApi();
  const config = loadApiCompositionConfig();
  await app.listen({ host: config.host, port: config.port });
  return app;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  try {
    const app = await startProductionApi();
    installApiShutdownHandlers(app);
  } catch {
    writeApiOperationalFailure('startup');
    process.exitCode = 1;
  }
}
