import { PublicRuntimeConfigurationSchema, REST_ROUTES } from '@zombio/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import type { RuntimeConfigurationService } from './service';

export async function registerRuntimeConfigurationRoutes(
  server: FastifyInstance,
  runtimeConfiguration: RuntimeConfigurationService,
): Promise<void> {
  const app = server.withTypeProvider<ZodTypeProvider>();
  app.get(
    REST_ROUTES.runtimeConfiguration.path,
    { schema: { response: { 200: PublicRuntimeConfigurationSchema } } },
    async () => runtimeConfiguration.get(),
  );
}
