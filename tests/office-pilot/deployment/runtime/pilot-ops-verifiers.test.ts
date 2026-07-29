import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { executeVerifier } from '../../../../scripts/pilot-ops/verifier-cli.mjs';
import {
  PILOT_RUN_ID,
  PILOT_VERIFIERS,
  probeWithAdapter,
  validateVerifierRecord,
  verifierContract,
} from '../../../../scripts/pilot-ops/verifier-contract.mjs';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];
const commitSha = '615ffaeeebc945b7f908a134149f7f54c4632d62';
const otherCommitSha = '90cd6844aba8bb1b58015801c313c6376e2b0fc0';
const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const contractArguments = [['--check-contract'], ['--mode', 'contract']] as const;
const contractModeGuard = `
import childProcess from 'node:child_process';
import dgram from 'node:dgram';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const denied = (action) => () => {
  throw new Error(\`Contract mode attempted \${action}\`);
};

process.env = new Proxy(process.env, {
  get(target, property, receiver) {
    if (property === 'EXPO_TOKEN' || property === 'RENDER_API_KEY') {
      throw new Error(\`Contract mode read credential \${property}\`);
    }
    return Reflect.get(target, property, receiver);
  },
});

childProcess.exec = denied('a child process');
childProcess.execFile = denied('a child process');
childProcess.fork = denied('a child process');
childProcess.spawn = denied('a child process');
dgram.createSocket = denied('network access');
http.get = denied('network access');
http.request = denied('network access');
http2.connect = denied('network access');
https.get = denied('network access');
https.request = denied('network access');
net.connect = denied('network access');
net.createConnection = denied('network access');
tls.connect = denied('network access');
globalThis.fetch = denied('network access');
globalThis.WebSocket = class {
  constructor() {
    throw new Error('Contract mode attempted network access');
  }
};
syncBuiltinESMExports();
`;
const contractModeGuardUrl = `data:text/javascript,${encodeURIComponent(contractModeGuard)}`;

const verifierNames = [
  'verify-production-contract',
  'verify-mobile-release-config',
  'verify-prerequisites',
  'verify-authorization',
  'verify-render-deployment',
  'probe-deployed-environment',
  'verify-eas-internal-builds',
  'verify-runbook-candidate',
  'verify-physical-device-evidence',
  'verify-dry-run-evidence',
  'verify-store-builds',
  'verify-distribution-submission',
  'verify-distribution-acceptance',
  'verify-distribution-install-smoke',
  'verify-release-candidate',
] as const;

type VerifierName = (typeof verifierNames)[number];

function record(verifier: VerifierName) {
  const contract = verifierContract(verifier);
  return {
    schemaVersion: 1,
    verifier,
    runId: PILOT_RUN_ID,
    nodeId: 'pilot-ops-contract-provider',
    commitSha,
    provider: contract.provider,
    observedAt: '2026-07-28T12:00:00.000Z',
    evidenceSha256: 'a'.repeat(64),
    status: 'passed',
    checks: contract.requiredChecks.map((name) => ({ name, result: 'passed' })),
  };
}

async function writeFixture(value: unknown) {
  const directory = await mkdtemp(join(tmpdir(), 'zombio-verifier-'));
  temporaryDirectories.push(directory);
  const path = join(directory, 'record.json');
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  return path;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true })));
});

describe('pilot operations verifier canary', () => {
  it('keeps both exact contract argv forms static and side-effect-free', async () => {
    expect(Object.keys(PILOT_VERIFIERS)).toEqual(verifierNames);
    for (const verifier of verifierNames) {
      const script = new URL(`../../../../scripts/pilot-ops/${verifier}.mjs`, import.meta.url);
      for (const argv of contractArguments) {
        const { stdout, stderr } = await execFileAsync(
          process.execPath,
          [
            '--permission',
            `--allow-fs-read=${repositoryRoot}`,
            '--import',
            contractModeGuardUrl,
            script.pathname,
            ...argv,
          ],
          {
            env: {
              RENDER_API_KEY: 'must-not-be-read',
              EXPO_TOKEN: 'must-not-be-read',
            },
          },
        );
        expect(stderr).toBe('');
        const output = JSON.parse(stdout);
        expect(output).toEqual({
          schemaVersion: 1,
          verifier,
          runId: PILOT_RUN_ID,
          provider: verifierContract(verifier).provider,
          mode: 'read-only',
          requiredChecks: verifierContract(verifier).requiredChecks,
        });
        expect(output).not.toHaveProperty('checks');
        expect(output).not.toHaveProperty('evidenceSha256');
        expect(output).not.toHaveProperty('observedAt');
        expect(output).not.toHaveProperty('status');
      }
    }
  });

  it('accepts one strict digest-only fixture for every verifier', () => {
    for (const verifier of verifierNames) {
      expect(validateVerifierRecord(record(verifier), { verifier, commitSha })).toMatchObject({
        verifier,
        commitSha,
        status: 'passed',
      });
    }
  });

  it('rejects malformed behavior-mode input for every verifier', async () => {
    const fixture = await writeFixture('{"schemaVersion":');
    for (const verifier of verifierNames) {
      await expect(
        executeVerifier(verifier, ['--commit', commitSha, '--record', fixture]),
      ).rejects.toThrow(/not valid JSON/u);
    }
  });

  it('rejects unredacted, wrong-commit, and wrong-provider fixtures for every verifier', () => {
    for (const verifier of verifierNames) {
      const valid = record(verifier);
      expect(() =>
        validateVerifierRecord(
          {
            ...valid,
            rawEvidence: {
              operatorEmail: 'operator@example.test',
              providerToken: 'secret',
              coordinates: [45.5, -122.6],
            },
          },
          { verifier, commitSha },
        ),
      ).toThrow(/unexpected or missing fields/u);
      expect(() => validateVerifierRecord(valid, { verifier, commitSha: otherCommitSha })).toThrow(
        /commit does not match/u,
      );
      expect(() =>
        validateVerifierRecord(
          { ...valid, provider: valid.provider === 'workspace' ? 'render' : 'workspace' },
          { verifier, commitSha },
        ),
      ).toThrow(/provider does not match/u);
    }
  });

  it('uses an injected read-only adapter for the live environment probe', async () => {
    const verifier = 'probe-deployed-environment';
    const value = record(verifier);
    let requests = 0;
    const summary = await probeWithAdapter({
      record: value,
      expectedCommit: commitSha,
      adapter: {
        async probe(request: { commitSha: string; provider: string; checks: readonly string[] }) {
          requests += 1;
          expect(request).toEqual({
            commitSha,
            provider: 'render',
            checks: verifierContract(verifier).requiredChecks,
          });
          return { ...request, status: 'passed' };
        },
      },
    });
    expect(requests).toBe(1);
    expect(summary).toMatchObject({ verifier, commitSha, provider: 'render', status: 'passed' });
    expect(summary).not.toHaveProperty('evidenceSha256');
  });
});
