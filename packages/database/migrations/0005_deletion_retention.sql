CREATE TYPE deletion_request_source AS ENUM ('authenticated', 'public_verified');
CREATE TYPE maintenance_outcome AS ENUM ('running', 'completed', 'failed');

ALTER TABLE account_deletion_requests
  ADD COLUMN source deletion_request_source NOT NULL DEFAULT 'authenticated',
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN last_attempt_at timestamptz,
  ADD COLUMN completion_counts privacy_safe_jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT deletion_attempt_count_nonnegative CHECK (attempt_count >= 0);

CREATE TABLE account_deletion_verification_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (octet_length(token_hash) = 32),
  CHECK (expires_at <= created_at + interval '30 minutes'),
  CHECK (expires_at > created_at),
  CHECK (used_at IS NULL OR used_at >= created_at)
);

CREATE TABLE maintenance_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  command text NOT NULL,
  outcome maintenance_outcome NOT NULL DEFAULT 'running',
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  affected_counts privacy_safe_jsonb NOT NULL DEFAULT '{}'::jsonb,
  failure_code text,
  CHECK (command IN (
    'deletions',
    'sessions',
    'idempotency-records',
    'notifications',
    'deletion-receipts',
    'round-records',
    'abuse-reports',
    'security-audits'
  )),
  CHECK ((outcome = 'running') = (completed_at IS NULL)),
  CHECK ((outcome = 'failed') = (failure_code IS NOT NULL)),
  CHECK (failure_code IS NULL OR char_length(failure_code) BETWEEN 1 AND 100)
);

CREATE INDEX account_deletion_verification_expiry_idx
  ON account_deletion_verification_tokens (expires_at)
  WHERE used_at IS NULL;
CREATE INDEX account_deletion_worker_idx
  ON account_deletion_requests (requested_at)
  WHERE canceled_at IS NULL AND completed_at IS NULL;
CREATE INDEX maintenance_runs_command_time_idx ON maintenance_runs (command, started_at);

COMMENT ON TABLE maintenance_runs IS
  'Privacy-safe maintenance outcomes and aggregate counts only. Deleted values, emails, tokens, report text, and coordinates are forbidden.';
