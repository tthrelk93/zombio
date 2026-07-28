import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { importRolloutRecord } from '../../../../scripts/pilot-ops/import-rollout-record.mjs';
import { executeRolloutRecordMutation } from '../../../../scripts/pilot-ops/mutation-adapter.mjs';
import {
  REQUIRED_CHECKS,
  safeRolloutSummary,
  validateRolloutRecord,
} from '../../../../scripts/pilot-ops/rollout-records.mjs';

const temporaryDirectories: string[] = [];
const commitSha = '615ffaeeebc945b7f908a134149f7f54c4632d62';

function record(kind: keyof typeof REQUIRED_CHECKS, evidence = 'a'.repeat(64)) {
  return {
    schemaVersion: 1,
    kind,
    runId: 'office-pilot-r1',
    nodeId: 'deployment-observability',
    commitSha,
    observedAt: '2026-07-28T12:00:00.000Z',
    evidenceSha256: evidence,
    status: 'passed',
    checks: REQUIRED_CHECKS[kind].map((name: string) => ({ name, result: 'passed' })),
  };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true })));
});

describe('rollout records', () => {
  it('requires the complete safe check set and emits a digest-only summary', () => {
    const value = record('render');
    expect(validateRolloutRecord(value)).toMatchObject({ kind: 'render', status: 'passed' });
    expect(safeRolloutSummary(value)).toEqual({
      schemaVersion: 1,
      kind: 'render',
      status: 'passed',
      commitSha,
      checkCount: REQUIRED_CHECKS.render.length,
      recordSha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
    });
    expect(() => validateRolloutRecord({ ...value, checks: value.checks.slice(1) })).toThrow(
      /incomplete/u,
    );
  });

  it('imports normalized records only outside the source branch', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zombio-rollout-'));
    temporaryDirectories.push(directory);
    const input = join(directory, 'input.json');
    const output = join(directory, 'records');
    await writeFile(input, JSON.stringify(record('physical-device')));
    const summary = await importRolloutRecord({
      inputPath: input,
      outputDirectory: output,
      kind: 'physical-device',
      commitSha,
    });
    expect(summary).toMatchObject({ kind: 'physical-device', directory: output });
    expect(await readFile(join(output, summary.file), 'utf8')).not.toMatch(
      /token|email|coordinate|report text/iu,
    );
  });

  it('commits an intent before lookup, adopts retries, and rejects conflicts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zombio-intent-'));
    temporaryDirectories.push(directory);
    let creates = 0;
    const desiredRecord = record('render');
    const desiredSha256 = safeRolloutSummary(desiredRecord).recordSha256;
    const adapter = {
      async lookup() {
        expect((await readdir(directory)).some((name) => name.endsWith('.intent.json'))).toBe(true);
        return null;
      },
      async create() {
        creates += 1;
        return { resourceId: 'render-record', desiredSha256 };
      },
    };
    const input = {
      intentDirectory: directory,
      runId: 'office-pilot-r1',
      nodeId: 'deployment-observability',
      commitSha,
      kind: 'render',
      desiredRecord,
      adapter,
    };
    expect(await executeRolloutRecordMutation(input)).toMatchObject({ action: 'created' });
    expect(await executeRolloutRecordMutation(input)).toMatchObject({ action: 'adopted' });
    expect(creates).toBe(1);
    await expect(
      executeRolloutRecordMutation({
        ...input,
        desiredRecord: record('render', 'b'.repeat(64)),
      }),
    ).rejects.toThrow(/conflicting mutation intent/u);
  });
});
