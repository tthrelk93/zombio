import { pathToFileURL } from 'node:url';

import type { FastifyInstance } from 'fastify';

import { buildApi } from './app';
import { loadApiCompositionConfig } from './composition';

export async function startApiServer(): Promise<FastifyInstance> {
  const config = loadApiCompositionConfig();
  const app = await buildApi({ compositionConfig: config });
  await app.listen({ host: config.host, port: config.port });
  return app;
}

export function installApiShutdownHandlers(app: FastifyInstance): void {
  let closing = false;
  const removeHandlers = () => {
    process.off('SIGINT', close);
    process.off('SIGTERM', close);
  };
  const close = () => {
    if (closing) return;
    closing = true;
    removeHandlers();
    void app.close().then(
      () => {
        process.exitCode = 0;
      },
      () => {
        process.exitCode = 1;
      },
    );
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await startApiServer();
  installApiShutdownHandlers(app);
}
