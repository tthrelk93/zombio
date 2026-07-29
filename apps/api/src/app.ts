import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';

import {
  createApiComposition,
  loadApiCompositionConfig,
  registerCompositionRoutes,
  type ApiComposition,
  type ApiCompositionConfig,
  type CreateApiCompositionOptions,
} from './composition';
import { registerAccountRoutes } from './modules/accounts';
import { registerAdminRoutes } from './modules/admin';
import { registerAuthRoutes } from './modules/auth';
import { registerDeletionRoutes } from './modules/deletion';
import { registerGameRoutes } from './modules/game';
import { registerPasskeyRoutes } from './modules/passkeys';
import { registerRoundRoutes } from './modules/rounds';
import { registerRuntimeConfigurationRoutes } from './modules/runtime-config';
import { registerSimulationRoutes } from './modules/simulation';

export interface BuildApiOptions {
  readonly composition?: ApiComposition;
  readonly compositionConfig?: ApiCompositionConfig;
  readonly compositionOptions?: CreateApiCompositionOptions;
  readonly fastify?: FastifyServerOptions;
}

export async function buildApi(options: BuildApiOptions = {}): Promise<FastifyInstance> {
  const app = Fastify(options.fastify);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(cors, { origin: true });
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(sensible);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  const ownsComposition = options.composition === undefined;
  const composition =
    options.composition ??
    (await createApiComposition(
      options.compositionConfig ?? loadApiCompositionConfig(),
      options.compositionOptions,
    ));

  if (composition.runtimeConfiguration.get().environment === 'development') {
    app.addHook('preValidation', async (request) => {
      if (request.method !== 'POST' || request.url.split('?')[0] !== '/api/v1/accounts') return;
      if (typeof request.body !== 'object' || request.body === null) return;
      const body = request.body as Record<string, unknown>;
      if (body.legalAcceptance !== undefined || typeof body.consent !== 'object') return;
      const consent = body.consent as Record<string, unknown>;
      const acceptedAt = consent.locationProcessingAcceptedAt;
      if (typeof acceptedAt !== 'string') return;
      request.body = {
        ...body,
        legalAcceptance: {
          acceptedAt,
          privacyVersion: consent.privacyVersion,
          termsVersion: consent.termsVersion,
        },
        locationConsent: { acceptedAt },
      };
    });
  }

  await registerAccountRoutes(app, { accounts: composition.accounts, auth: composition.auth });
  await registerAuthRoutes(app, composition.auth);
  await registerRoundRoutes(app, { auth: composition.auth, rounds: composition.rounds });
  await registerGameRoutes(app, { auth: composition.auth, game: composition.game });
  await registerPasskeyRoutes(app, {
    auth: composition.auth,
    elevation: composition.elevation,
    passkeys: composition.passkeys,
  });
  await registerAdminRoutes(app, {
    admin: composition.admin,
    auth: composition.auth,
    elevation: composition.elevation,
  });
  await registerSimulationRoutes(app, {
    auth: composition.auth,
    simulation: composition.simulation,
  });
  await registerDeletionRoutes(app, composition.deletion);
  await registerRuntimeConfigurationRoutes(app, composition.runtimeConfiguration);
  await registerCompositionRoutes(app, composition);

  if (ownsComposition) {
    app.addHook('onClose', () => composition.close());
  }
  return app;
}
