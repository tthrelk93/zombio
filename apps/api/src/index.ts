import { SERVICE_PORTS } from '@zombio/contracts';

export interface ApiRuntimeConfig {
  readonly host: string;
  readonly port: number;
}

export const defaultApiRuntimeConfig: ApiRuntimeConfig = {
  host: '0.0.0.0',
  port: SERVICE_PORTS.api,
};

// Route registration and process startup belong to the API implementation node.
