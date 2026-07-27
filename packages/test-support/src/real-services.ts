import pg from 'pg';
import { createClient } from 'redis';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';

const { Pool } = pg;

export interface RealServiceEnvironment {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  stop(): Promise<void>;
}

async function waitForPostgres(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    let lastError: unknown;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        await pool.query('SELECT 1');
        return;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    throw lastError;
  } finally {
    await pool.end();
  }
}

async function waitForRedis(redisUrl: string): Promise<void> {
  const client = createClient({ url: redisUrl });
  await client.connect();
  try {
    if ((await client.ping()) !== 'PONG') {
      throw new Error('Redis Testcontainer did not respond to PING');
    }
  } finally {
    await client.quit();
  }
}

export async function startRealServiceEnvironment(): Promise<RealServiceEnvironment> {
  let postgres: StartedTestContainer | undefined;
  let redis: StartedTestContainer | undefined;

  try {
    [postgres, redis] = await Promise.all([
      new GenericContainer('postgres:17-alpine')
        .withEnvironment({
          POSTGRES_DB: 'zombio_validation',
          POSTGRES_PASSWORD: 'zombio-validation-only',
          POSTGRES_USER: 'zombio',
        })
        .withExposedPorts(5432)
        .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/))
        .start(),
      new GenericContainer('redis:8-alpine')
        .withCommand(['redis-server', '--appendonly', 'no', '--save', ''])
        .withExposedPorts(6379)
        .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
        .start(),
    ]);

    const databaseUrl = `postgresql://zombio:zombio-validation-only@${postgres.getHost()}:${postgres.getMappedPort(5432)}/zombio_validation`;
    const redisUrl = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
    await Promise.all([waitForPostgres(databaseUrl), waitForRedis(redisUrl)]);

    return {
      databaseUrl,
      redisUrl,
      async stop() {
        await Promise.all([postgres?.stop(), redis?.stop()]);
      },
    };
  } catch (error) {
    await Promise.all([postgres?.stop(), redis?.stop()]);
    throw error;
  }
}
