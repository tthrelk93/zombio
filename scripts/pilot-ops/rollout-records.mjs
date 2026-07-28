import { createHash } from 'node:crypto';

export const ROLLOUT_RECORD_KINDS = [
  'prerequisite',
  'authorization',
  'render',
  'eas',
  'physical-device',
  'dry-run',
  'distribution',
  'release',
];

export const REQUIRED_CHECKS = Object.freeze({
  prerequisite: ['clean-source', 'shared-contracts', 'validation-contract', 'workspace-install'],
  authorization: [
    'expires-after-observation',
    'named-operator',
    'scoped-action',
    'second-reviewer',
  ],
  render: [
    'api-no-migration-privilege',
    'api-singleton',
    'auto-deploy-disabled',
    'cron-identities',
    'location-redis-transient',
    'postgres-paid-pitr',
    'predeploy-migrations',
    'region-oregon',
    'runtime-redis-transient',
    'static-admin',
    'static-public',
  ],
  eas: ['android-build-commit', 'credentials-reviewed', 'ios-build-commit', 'no-submit'],
  'physical-device': [
    'android-checklist',
    'background-stop',
    'deletion',
    'generic-push',
    'ios-checklist',
    'safety',
    'ttl-expiry',
  ],
  'dry-run': ['browser', 'integration', 'load-smoke', 'no-provider-mutation'],
  distribution: ['artifact-commit', 'internal-only', 'roster-reviewed'],
  release: ['all-gates-current', 'tag-commit', 'two-person-approval'],
});

const IDENTIFIER = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;
const COMMIT = /^[0-9a-f]{40}$/u;
const SAFE_CHECK = /^[a-z0-9][a-z0-9-]{0,62}$/u;

function canonicalRecord(value) {
  const checks = value.checks.map((check) => ({ name: check.name, result: check.result }));
  return `${JSON.stringify({
    schemaVersion: value.schemaVersion,
    kind: value.kind,
    runId: value.runId,
    nodeId: value.nodeId,
    commitSha: value.commitSha,
    observedAt: value.observedAt,
    evidenceSha256: value.evidenceSha256,
    status: value.status,
    checks,
  })}\n`;
}

function exactKeys(value, expected, context) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    throw new Error(`${context} has unexpected or missing fields`);
  }
}

export function validateRolloutRecord(value, expected = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Rollout record must be an object');
  }
  exactKeys(
    value,
    [
      'schemaVersion',
      'kind',
      'runId',
      'nodeId',
      'commitSha',
      'observedAt',
      'evidenceSha256',
      'status',
      'checks',
    ],
    'Rollout record',
  );
  if (value.schemaVersion !== 1) throw new Error('Unsupported rollout record schema');
  if (!ROLLOUT_RECORD_KINDS.includes(value.kind)) throw new Error('Unknown rollout record kind');
  if (!IDENTIFIER.test(value.runId) || !IDENTIFIER.test(value.nodeId)) {
    throw new Error('Rollout run and node identifiers are invalid');
  }
  if (!COMMIT.test(value.commitSha)) throw new Error('Rollout record commit is invalid');
  if (!SHA256.test(value.evidenceSha256)) throw new Error('Evidence digest is invalid');
  if (value.status !== 'passed') throw new Error('Rollout record has not passed');
  const observedAt = new Date(value.observedAt);
  if (!Number.isFinite(observedAt.valueOf()) || observedAt.toISOString() !== value.observedAt) {
    throw new Error('observedAt must be a canonical UTC timestamp');
  }
  if (!Array.isArray(value.checks)) throw new Error('Rollout checks must be an array');
  const checks = value.checks.map((check) => {
    if (check === null || typeof check !== 'object' || Array.isArray(check)) {
      throw new Error('Rollout check must be an object');
    }
    exactKeys(check, ['name', 'result'], 'Rollout check');
    if (!SAFE_CHECK.test(check.name) || check.result !== 'passed') {
      throw new Error('Rollout check is invalid or has not passed');
    }
    return check.name;
  });
  if (new Set(checks).size !== checks.length) throw new Error('Rollout checks must be unique');
  const required = REQUIRED_CHECKS[value.kind];
  if (JSON.stringify([...checks].sort()) !== JSON.stringify([...required].sort())) {
    throw new Error(`Rollout ${value.kind} checks are incomplete`);
  }
  if (expected.kind !== undefined && value.kind !== expected.kind) {
    throw new Error('Rollout record kind does not match the requested import');
  }
  if (expected.commitSha !== undefined && value.commitSha !== expected.commitSha) {
    throw new Error('Rollout record commit does not match the requested commit');
  }
  return Object.freeze({ ...value, checks: Object.freeze(value.checks.map(Object.freeze)) });
}

export function serializeRolloutRecord(value) {
  return canonicalRecord(validateRolloutRecord(value));
}

export function rolloutRecordSha256(value) {
  return createHash('sha256').update(serializeRolloutRecord(value)).digest('hex');
}

export function safeRolloutSummary(value) {
  const record = validateRolloutRecord(value);
  return {
    schemaVersion: 1,
    kind: record.kind,
    status: record.status,
    commitSha: record.commitSha,
    checkCount: record.checks.length,
    recordSha256: rolloutRecordSha256(record),
  };
}
