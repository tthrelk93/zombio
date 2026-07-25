import { PORTS } from '@zombio/contracts';
import { z } from 'zod';

export const ApiEnvironmentSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    API_HOST: z.string().default('0.0.0.0'),
    API_PORT: z.coerce.number().int().positive().default(PORTS.apiInternal),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32),
    LOCATION_TOKEN_SECRET: z.string().min(32),
    LOG_LEVEL: z
      .enum(['trace', 'debug', 'info', 'warn', 'error'])
      .default('info'),
  })
  .strict();

export type ApiEnvironment = z.infer<typeof ApiEnvironmentSchema>;

export interface ApiApplication {
  start(): Promise<void>;
  stop(): Promise<void>;
}
