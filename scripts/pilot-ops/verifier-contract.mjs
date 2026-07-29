import { createHash } from 'node:crypto';

const IDENTIFIER = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const COMMIT = /^[0-9a-f]{40}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;

export const PILOT_RUN_ID = 'zombio-office-pilot-r2';

export const PILOT_VERIFIERS = Object.freeze({
  'verify-production-contract': {
    provider: 'workspace',
    checks: [
      'deployment-contract-valid',
      'render-resource-names-isolated',
      'production-boundary-pinned',
    ],
  },
  'verify-mobile-release-config': {
    provider: 'eas',
    checks: [
      'application-identifiers-pinned',
      'internal-profiles-declared',
      'production-profile-declared',
    ],
  },
  'verify-prerequisites': {
    provider: 'workspace',
    checks: ['clean-source', 'shared-contracts', 'validation-contract', 'workspace-install'],
  },
  'verify-authorization': {
    provider: 'authorization',
    checks: [
      'expires-after-observation',
      'named-operator',
      'provider-scoped',
      'scoped-action',
      'second-reviewer',
    ],
  },
  'verify-render-deployment': {
    provider: 'render',
    checks: [
      'api-no-migration-privilege',
      'api-singleton',
      'approved-commit',
      'auto-deploy-disabled',
      'cron-identities',
      'location-redis-transient',
      'postgres-paid-pitr',
      'predeploy-migrations',
      'region-oregon',
      'resource-names-isolated',
      'runtime-redis-transient',
      'static-admin',
      'static-public',
    ],
  },
  'probe-deployed-environment': {
    provider: 'render',
    checks: [
      'api-health-read-only',
      'approved-commit',
      'metrics-auth-boundary',
      'public-health-read-only',
    ],
  },
  'verify-eas-internal-builds': {
    provider: 'eas',
    checks: ['android-build-commit', 'credentials-reviewed', 'ios-build-commit', 'no-submit'],
  },
  'verify-runbook-candidate': {
    provider: 'workspace',
    checks: ['deployment-runbook-current', 'incident-runbook-current', 'rollout-records-current'],
  },
  'verify-physical-device-evidence': {
    provider: 'device-lab',
    checks: [
      'android-checklist',
      'background-stop',
      'deletion',
      'generic-push',
      'ios-checklist',
      'safety',
      'ttl-expiry',
    ],
  },
  'verify-dry-run-evidence': {
    provider: 'workspace',
    checks: ['browser', 'integration', 'load-smoke', 'no-provider-mutation'],
  },
  'verify-store-builds': {
    provider: 'eas',
    checks: [
      'android-artifact-commit',
      'credentials-reviewed',
      'ios-artifact-commit',
      'store-profiles',
    ],
  },
  'verify-distribution-submission': {
    provider: 'distribution',
    checks: ['artifact-commit', 'authorized-submission', 'idempotency-key', 'roster-reviewed'],
  },
  'verify-distribution-acceptance': {
    provider: 'distribution',
    checks: ['android-accepted', 'ios-accepted', 'reviewer-confirmed'],
  },
  'verify-distribution-install-smoke': {
    provider: 'device-lab',
    checks: ['android-install', 'ios-install', 'production-api-origin', 'tester-roster'],
  },
  'verify-release-candidate': {
    provider: 'release',
    checks: ['all-gates-current', 'distribution-current', 'tag-commit', 'two-person-approval'],
  },
});

const RECORD_FIELDS = [
  'schemaVersion',
  'verifier',
  'runId',
  'nodeId',
  'commitSha',
  'provider',
  'observedAt',
  'evidenceSha256',
  'status',
  'checks',
];

function exactKeys(value, expected, context) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    throw new Error(`${context} has unexpected or missing fields`);
  }
}

function definitionFor(verifier) {
  const definition = PILOT_VERIFIERS[verifier];
  if (definition === undefined) throw new Error('Unknown pilot verifier');
  return definition;
}

function canonicalRecord(value) {
  return `${JSON.stringify({
    schemaVersion: value.schemaVersion,
    verifier: value.verifier,
    runId: value.runId,
    nodeId: value.nodeId,
    commitSha: value.commitSha,
    provider: value.provider,
    observedAt: value.observedAt,
    evidenceSha256: value.evidenceSha256,
    status: value.status,
    checks: value.checks.map(({ name, result }) => ({ name, result })),
  })}\n`;
}

export function verifierContract(verifier) {
  const definition = definitionFor(verifier);
  return Object.freeze({
    schemaVersion: 1,
    verifier,
    runId: PILOT_RUN_ID,
    provider: definition.provider,
    mode: 'read-only',
    requiredChecks: Object.freeze([...definition.checks]),
  });
}

export function validateVerifierRecord(value, { verifier, commitSha } = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Verifier record must be an object');
  }
  exactKeys(value, RECORD_FIELDS, 'Verifier record');
  if (value.schemaVersion !== 1) throw new Error('Unsupported verifier record schema');
  if (typeof value.verifier !== 'string') throw new Error('Verifier name is invalid');
  const definition = definitionFor(value.verifier);
  if (verifier !== undefined && value.verifier !== verifier) {
    throw new Error('Verifier record does not match this entrypoint');
  }
  if (value.runId !== PILOT_RUN_ID || !IDENTIFIER.test(value.nodeId)) {
    throw new Error('Verifier run or node identifier is invalid');
  }
  if (!COMMIT.test(value.commitSha)) throw new Error('Verifier record commit is invalid');
  if (commitSha !== undefined && value.commitSha !== commitSha) {
    throw new Error('Verifier record commit does not match the requested commit');
  }
  if (value.provider !== definition.provider) {
    throw new Error('Verifier record provider does not match the verifier contract');
  }
  if (!SHA256.test(value.evidenceSha256)) throw new Error('Evidence digest is invalid');
  if (value.status !== 'passed') throw new Error('Verifier record has not passed');
  const observedAt = new Date(value.observedAt);
  if (!Number.isFinite(observedAt.valueOf()) || observedAt.toISOString() !== value.observedAt) {
    throw new Error('observedAt must be a canonical UTC timestamp');
  }
  if (!Array.isArray(value.checks)) throw new Error('Verifier checks must be an array');
  const checkNames = value.checks.map((check) => {
    if (check === null || typeof check !== 'object' || Array.isArray(check)) {
      throw new Error('Verifier check must be an object');
    }
    exactKeys(check, ['name', 'result'], 'Verifier check');
    if (typeof check.name !== 'string' || check.result !== 'passed') {
      throw new Error('Verifier check is invalid or has not passed');
    }
    return check.name;
  });
  if (JSON.stringify(checkNames) !== JSON.stringify(definition.checks)) {
    throw new Error('Verifier checks are incomplete or out of order');
  }
  return Object.freeze({
    ...value,
    checks: Object.freeze(value.checks.map((check) => Object.freeze({ ...check }))),
  });
}

export function serializeVerifierRecord(value) {
  return canonicalRecord(validateVerifierRecord(value));
}

export function verifierRecordSha256(value) {
  return createHash('sha256').update(serializeVerifierRecord(value)).digest('hex');
}

export function safeVerifierSummary(value, expected = {}) {
  const record = validateVerifierRecord(value, expected);
  return Object.freeze({
    schemaVersion: 1,
    verifier: record.verifier,
    runId: record.runId,
    nodeId: record.nodeId,
    commitSha: record.commitSha,
    provider: record.provider,
    status: record.status,
    observedAt: record.observedAt,
    checkCount: record.checks.length,
    recordSha256: verifierRecordSha256(record),
  });
}

export function validateProbeResult(value, { commitSha, provider, checks }) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Probe result must be an object');
  }
  exactKeys(value, ['commitSha', 'provider', 'status', 'checks'], 'Probe result');
  if (value.commitSha !== commitSha || value.provider !== provider || value.status !== 'passed') {
    throw new Error('Probe result does not match the requested environment');
  }
  if (!Array.isArray(value.checks) || JSON.stringify(value.checks) !== JSON.stringify(checks)) {
    throw new Error('Probe result checks do not match the verifier contract');
  }
  return Object.freeze({ ...value, checks: Object.freeze([...value.checks]) });
}

export async function probeWithAdapter({ record, expectedCommit, adapter }) {
  const verifier = 'probe-deployed-environment';
  const normalized = validateVerifierRecord(record, { verifier, commitSha: expectedCommit });
  if (adapter === null || typeof adapter !== 'object' || typeof adapter.probe !== 'function') {
    throw new Error('A read-only probe adapter is required');
  }
  const contract = verifierContract(verifier);
  const result = await adapter.probe(
    Object.freeze({
      commitSha: normalized.commitSha,
      provider: contract.provider,
      checks: contract.requiredChecks,
    }),
  );
  validateProbeResult(result, {
    commitSha: normalized.commitSha,
    provider: contract.provider,
    checks: contract.requiredChecks,
  });
  return safeVerifierSummary(normalized, { verifier, commitSha: expectedCommit });
}
