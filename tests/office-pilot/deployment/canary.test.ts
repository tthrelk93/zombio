import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { OfficePilotDeploymentContractSchema } from '@zombio/contracts';

describe('office-pilot deployment discovery contract', () => {
  it('discovers a tracked canary without starting services or browsers', async () => {
    const [manifest, wrappers] = await Promise.all([
      readFile(new URL('../../../apps/public/package.json', import.meta.url), 'utf8'),
      readFile(new URL('../../../scripts/validation-contracts.mjs', import.meta.url), 'utf8'),
    ]);
    expect(JSON.parse(manifest)).toMatchObject({ name: '@zombio/public', private: true });
    expect(wrappers).toContain("'office-pilot-integration'");
    expect(
      OfficePilotDeploymentContractSchema.parse({
        adminOrigin: 'https://admin.example.test',
        apiOrigin: 'https://api.example.test',
        apiRunsMigrations: false,
        automaticDeployment: false,
        commitSha: '615ffaeeebc945b7f908a134149f7f54c4632d62',
        publicOrigin: 'https://www.example.test',
        redis: [
          { appendOnly: false, persistentDisk: false, role: 'location', snapshotSchedule: '' },
          { appendOnly: false, persistentDisk: false, role: 'runtime', snapshotSchedule: '' },
        ],
        region: 'oregon',
      }).redis.map(({ role }) => role),
    ).toEqual(['location', 'runtime']);
  });
});
