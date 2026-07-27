import { SERVICE_PORTS } from '@zombio/contracts';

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

// Process startup and authenticated route registration belong to later API implementation nodes.
