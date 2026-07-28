import { readFile } from 'node:fs/promises';

import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

describe('Render production declaration', () => {
  it('pins the Oregon service boundary and leaves deployment manual', async () => {
    const manifest = parse(
      await readFile(new URL('../../../../render.yaml', import.meta.url), 'utf8'),
    ) as {
      databases: Array<Record<string, unknown>>;
      envVarGroups: Array<Record<string, unknown>>;
      services: Array<Record<string, unknown>>;
    };
    const api = manifest.services.find(({ name }) => name === 'zombio-office-pilot-r2-api');
    const redis = manifest.services.filter(({ name }) => String(name).endsWith('-redis'));
    const staticSites = manifest.services.filter(({ runtime }) => runtime === 'static');
    const crons = manifest.services.filter(({ type }) => type === 'cron');

    expect(manifest.databases).toEqual([
      expect.objectContaining({
        name: 'zombio-office-pilot-r2-postgres',
        region: 'oregon',
        plan: 'pro-4gb',
        ipAllowList: [],
      }),
    ]);
    expect(api).toEqual(
      expect.objectContaining({
        region: 'oregon',
        autoDeploy: false,
        preDeployCommand: 'node scripts/pilot-ops/predeploy.mjs',
      }),
    );
    expect(redis).toHaveLength(2);
    expect(redis.every((service) => service.type === 'pserv' && service.autoDeploy === false)).toBe(
      true,
    );
    expect(redis.every((service) => !Object.hasOwn(service, 'disk'))).toBe(true);
    expect(staticSites.map(({ name }) => name).sort()).toEqual([
      'zombio-office-pilot-r2-admin',
      'zombio-office-pilot-r2-public',
    ]);
    expect(crons.map(({ name }) => name).sort()).toEqual([
      'zombio-office-pilot-r2-deletion-cron',
      'zombio-office-pilot-r2-retention-cron',
    ]);
    expect(manifest.services.every(({ autoDeploy }) => autoDeploy === false)).toBe(true);
    expect(
      [...manifest.databases, ...manifest.envVarGroups, ...manifest.services].every(({ name }) =>
        String(name).startsWith('zombio-office-pilot-r2-'),
      ),
    ).toBe(true);
    expect(JSON.stringify(manifest)).not.toContain('zombio-pilot-');
  });

  it('disables Redis persistence and API-start migration privilege', async () => {
    const [redisConfig, apiStart, productionServer, predeploy, contract] = await Promise.all([
      readFile(new URL('../../../../infra/redis/redis.conf', import.meta.url), 'utf8'),
      readFile(new URL('../../../../infra/render/start-api.sh', import.meta.url), 'utf8'),
      readFile(
        new URL('../../../../apps/api/src/observability/production-server.ts', import.meta.url),
        'utf8',
      ),
      readFile(new URL('../../../../scripts/pilot-ops/predeploy.mjs', import.meta.url), 'utf8'),
      readFile(
        new URL('../../../../infra/render/deployment-contract.json', import.meta.url),
        'utf8',
      ),
    ]);
    expect(redisConfig).toMatch(/appendonly no/u);
    expect(redisConfig).toMatch(/save ""/u);
    expect(apiStart).toContain('unset ZOMBIO_MIGRATION_DATABASE_URL');
    expect(apiStart).toContain('unset ZOMBIO_DELETION_DATABASE_PASSWORD');
    expect(apiStart).toContain('unset ZOMBIO_RETENTION_DATABASE_PASSWORD');
    expect(productionServer).toContain('runMigrations: false');
    expect(predeploy).toContain('procedure_record.prosecdef');
    expect(predeploy).toContain(
      'REVOKE ALL ON FUNCTION process_pending_account_deletions(integer) FROM PUBLIC',
    );
    expect(predeploy).toContain(
      'GRANT EXECUTE ON FUNCTION process_pending_account_deletions(integer) TO zombio_deletion_worker',
    );
    expect(JSON.parse(contract)).toMatchObject({
      provider: 'render',
      region: 'oregon',
      resourcePrefix: 'zombio-office-pilot-r2',
      resourceNames: {
        admin: 'zombio-office-pilot-r2-admin',
        api: 'zombio-office-pilot-r2-api',
        database: 'zombio-office-pilot-r2-postgres',
        deletionCron: 'zombio-office-pilot-r2-deletion-cron',
        locationRedis: 'zombio-office-pilot-r2-location-redis',
        public: 'zombio-office-pilot-r2-public',
        retentionCron: 'zombio-office-pilot-r2-retention-cron',
        runtimeRedis: 'zombio-office-pilot-r2-runtime-redis',
      },
      automaticDeployment: false,
      apiRunsMigrations: false,
      database: { paid: true, pointInTimeRecovery: true },
      redis: [
        { role: 'location', appendOnly: false, snapshotSchedule: '', persistentDisk: false },
        { role: 'runtime', appendOnly: false, snapshotSchedule: '', persistentDisk: false },
      ],
    });
  });
});
