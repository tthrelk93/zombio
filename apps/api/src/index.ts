import { pathToFileURL } from 'node:url';

import { SERVICE_PORTS } from '@zombio/contracts';

import { installApiShutdownHandlers, startApiServer } from './server';

export interface ApiRuntimeConfig {
  readonly host: string;
  readonly port: number;
}

export const defaultApiRuntimeConfig: ApiRuntimeConfig = {
  host: '0.0.0.0',
  port: SERVICE_PORTS.api,
};

export {
  ADULT_ELIGIBILITY_PROOF_TTL_MS,
  registerAdultEligibilityProofRoute,
} from './modules/auth/adult-eligibility';
export { buildApi, type BuildApiOptions } from './app';
export * from './composition';
export { installApiShutdownHandlers, startApiServer } from './server';

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await startApiServer();
  installApiShutdownHandlers(app);
}
