CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE account_status AS ENUM ('active', 'suspended', 'deletion_pending', 'deleted');
CREATE TYPE adult_eligibility_status AS ENUM ('unverified', 'eligible', 'ineligible');
CREATE TYPE round_status AS ENUM ('scheduled', 'active', 'completed', 'canceled');
CREATE TYPE participant_state AS ENUM (
  'survivor',
  'infection_pending',
  'zombie_incubating',
  'zombie_active'
);
CREATE TYPE infection_status AS ENUM ('pending', 'reversed', 'confirmed', 'canceled');
CREATE TYPE device_platform AS ENUM ('ios', 'android');
CREATE TYPE proximity_source AS ENUM ('simulated', 'device_gps');
CREATE TYPE delivery_status AS ENUM ('pending', 'sent', 'failed', 'discarded');
CREATE TYPE abuse_report_status AS ENUM ('open', 'reviewing', 'resolved', 'dismissed');
CREATE TYPE audit_outcome AS ENUM ('accepted', 'rejected', 'failed');
CREATE TYPE consent_kind AS ENUM ('terms', 'privacy', 'location_processing');
CREATE TYPE forfeit_reason AS ENUM ('player_request', 'safety', 'connectivity');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zombio_app') THEN
    CREATE ROLE zombio_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zombio_audit_retention') THEN
    CREATE ROLE zombio_audit_retention NOLOGIN;
  END IF;
  EXECUTE format('GRANT zombio_app, zombio_audit_retention TO %I', current_user);
END;
$$;

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'security_audits'
     AND TG_OP = 'DELETE'
     AND current_user = 'zombio_audit_retention'
     AND current_setting('zombio.audit_retention', true) = 'enabled' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

CREATE DOMAIN privacy_safe_jsonb AS jsonb
CHECK (
  VALUE::text !~* '"(latitude|longitude|coordinates?|geohash|precise_location|location_sample)"[[:space:]]*:'
);

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  password_hash text NOT NULL,
  status account_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);

CREATE TABLE account_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  terms_version text NOT NULL,
  privacy_version text NOT NULL,
  location_processing_accepted_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (account_id, terms_version, privacy_version)
);

CREATE TABLE consent_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  consent consent_kind NOT NULL,
  reason text,
  idempotency_key text NOT NULL,
  withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (account_id, idempotency_key),
  CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500)
);

CREATE TABLE adult_eligibility_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status adult_eligibility_status NOT NULL,
  policy_version text NOT NULL,
  attested_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (char_length(policy_version) BETWEEN 1 AND 32)
);

CREATE TABLE players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (char_length(display_name) BETWEEN 2 AND 40)
);

CREATE TABLE player_pair_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blocker_player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  blocked_player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  UNIQUE (blocker_player_id, idempotency_key),
  CHECK (blocker_player_id <> blocked_player_id),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE TABLE devices (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform device_platform NOT NULL,
  push_token_ciphertext bytea NOT NULL,
  push_token_hash bytea NOT NULL UNIQUE,
  app_version text NOT NULL,
  locale text NOT NULL,
  time_zone text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  CHECK (octet_length(push_token_hash) = 32)
);

CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  refresh_token_hash bytea NOT NULL UNIQUE,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  CHECK (octet_length(refresh_token_hash) = 32),
  CHECK (expires_at > issued_at)
);

CREATE TABLE rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  status round_status NOT NULL DEFAULT 'scheduled',
  starts_at timestamptz NOT NULL,
  ended_at timestamptz,
  winner_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  event_revision bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (char_length(name) BETWEEN 1 AND 100),
  CHECK (event_revision >= 0),
  CHECK ((status IN ('completed', 'canceled')) = (ended_at IS NOT NULL)),
  CHECK (ended_at IS NULL OR ended_at >= starts_at)
);

CREATE TABLE round_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  state participant_state NOT NULL DEFAULT 'survivor',
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  infected_at timestamptz,
  immunity_ends_at timestamptz,
  incubation_ends_at timestamptz,
  revision bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (round_id, player_id),
  CHECK (revision >= 0),
  CHECK (immunity_ends_at IS NULL OR immunity_ends_at > joined_at),
  CHECK (incubation_ends_at IS NULL OR incubation_ends_at > infected_at),
  CHECK ((state IN ('zombie_incubating', 'zombie_active')) = (infected_at IS NOT NULL)),
  CHECK ((state = 'zombie_incubating') = (incubation_ends_at IS NOT NULL))
);

CREATE TABLE round_forfeits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id uuid NOT NULL UNIQUE REFERENCES round_participants(id) ON DELETE CASCADE,
  reason forfeit_reason NOT NULL,
  idempotency_key text NOT NULL,
  forfeited_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (participant_id, idempotency_key)
);

CREATE TABLE proximity_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opaque_token_hash bytea NOT NULL UNIQUE,
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  attacker_participant_id uuid NOT NULL REFERENCES round_participants(id) ON DELETE CASCADE,
  target_participant_id uuid NOT NULL REFERENCES round_participants(id) ON DELETE CASCADE,
  source proximity_source NOT NULL,
  verified_within_threshold boolean NOT NULL,
  observed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (attacker_participant_id <> target_participant_id),
  CHECK (octet_length(opaque_token_hash) = 32),
  CHECK (expires_at > observed_at),
  CHECK (consumed_at IS NULL OR consumed_at >= observed_at)
);

CREATE TABLE infection_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  attacker_participant_id uuid NOT NULL REFERENCES round_participants(id) ON DELETE RESTRICT,
  target_participant_id uuid NOT NULL REFERENCES round_participants(id) ON DELETE RESTRICT,
  proximity_evidence_id uuid NOT NULL UNIQUE REFERENCES proximity_evidence(id) ON DELETE RESTRICT,
  status infection_status NOT NULL DEFAULT 'pending',
  attempted_at timestamptz NOT NULL,
  reversal_deadline timestamptz NOT NULL,
  reversed_at timestamptz,
  confirmed_at timestamptz,
  canceled_at timestamptz,
  created_by_idempotency_key text NOT NULL,
  CHECK (attacker_participant_id <> target_participant_id),
  CHECK (reversal_deadline > attempted_at),
  CHECK ((status = 'reversed') = (reversed_at IS NOT NULL)),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
  CHECK ((status = 'canceled') = (canceled_at IS NOT NULL)),
  CHECK (num_nonnulls(reversed_at, confirmed_at, canceled_at) <= 1),
  UNIQUE (round_id, created_by_idempotency_key)
);

CREATE TABLE round_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  revision bigint NOT NULL,
  event_type text NOT NULL,
  actor_participant_id uuid REFERENCES round_participants(id) ON DELETE SET NULL,
  subject_participant_id uuid REFERENCES round_participants(id) ON DELETE SET NULL,
  infection_attempt_id uuid REFERENCES infection_attempts(id) ON DELETE SET NULL,
  occurred_at timestamptz NOT NULL,
  payload privacy_safe_jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id text,
  UNIQUE (round_id, revision),
  CHECK (revision > 0),
  CHECK (char_length(event_type) BETWEEN 1 AND 100)
);

CREATE TABLE idempotency_records (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  scope text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash bytea NOT NULL,
  response_status smallint,
  response_body privacy_safe_jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, scope, idempotency_key),
  CHECK (octet_length(request_hash) = 32),
  CHECK (response_status IS NULL OR response_status BETWEEN 100 AND 599),
  CHECK (expires_at > created_at)
);

CREATE TABLE notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  notification_type text NOT NULL,
  payload privacy_safe_jsonb NOT NULL,
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0,
  locked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (attempt_count >= 0),
  CHECK (expires_at > created_at)
);

CREATE TABLE notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id uuid NOT NULL REFERENCES notification_outbox(id) ON DELETE CASCADE,
  status delivery_status NOT NULL,
  provider_message_id text,
  provider_error_code text,
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE abuse_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_player_id uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  reported_player_id uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  round_id uuid REFERENCES rounds(id) ON DELETE SET NULL,
  category text NOT NULL,
  description text NOT NULL,
  status abuse_report_status NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  CHECK (reporter_player_id <> reported_player_id),
  CHECK (char_length(description) BETWEEN 1 AND 2000),
  CHECK ((status IN ('resolved', 'dismissed')) = (resolved_at IS NOT NULL))
);

CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid REFERENCES abuse_reports(id) ON DELETE SET NULL,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  admin_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  action text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (char_length(action) BETWEEN 1 AND 100),
  CHECK (char_length(reason) BETWEEN 1 AND 1000)
);

CREATE TABLE security_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_type text NOT NULL,
  actor_id uuid,
  action text NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid,
  request_id text,
  outcome audit_outcome NOT NULL,
  redacted_context privacy_safe_jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (char_length(actor_type) BETWEEN 1 AND 50),
  CHECK (char_length(action) BETWEEN 1 AND 100),
  CHECK (char_length(subject_type) BETWEEN 1 AND 100)
);

CREATE FUNCTION purge_expired_security_audits()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  deleted_count bigint;
BEGIN
  PERFORM set_config('zombio.audit_retention', 'enabled', true);
  DELETE FROM public.security_audits
  WHERE occurred_at < clock_timestamp() - interval '30 days';
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

ALTER FUNCTION purge_expired_security_audits()
  OWNER TO zombio_audit_retention;
REVOKE ALL ON FUNCTION purge_expired_security_audits() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_expired_security_audits()
  TO zombio_audit_retention;

CREATE TABLE account_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  effective_at timestamptz NOT NULL,
  canceled_at timestamptz,
  completed_at timestamptz,
  CHECK (effective_at >= requested_at),
  CHECK (num_nonnulls(canceled_at, completed_at) <= 1)
);

CREATE UNIQUE INDEX one_open_deletion_request_per_account
  ON account_deletion_requests (account_id)
  WHERE canceled_at IS NULL AND completed_at IS NULL;
CREATE UNIQUE INDEX one_pending_infection_per_target
  ON infection_attempts (round_id, target_participant_id)
  WHERE status = 'pending';
CREATE INDEX rounds_status_starts_at_idx ON rounds (status, starts_at);
CREATE INDEX participants_round_state_idx ON round_participants (round_id, state);
CREATE INDEX proximity_token_expiry_idx ON proximity_evidence (opaque_token_hash, expires_at);
CREATE INDEX infection_resolution_idx ON infection_attempts (status, reversal_deadline);
CREATE INDEX round_events_round_time_idx ON round_events (round_id, occurred_at);
CREATE INDEX idempotency_expiry_idx ON idempotency_records (expires_at);
CREATE INDEX notification_outbox_ready_idx
  ON notification_outbox (available_at)
  WHERE locked_at IS NULL;
CREATE INDEX abuse_reports_status_time_idx ON abuse_reports (status, created_at);
CREATE INDEX security_audits_time_idx ON security_audits (occurred_at);
CREATE UNIQUE INDEX one_active_pair_block
  ON player_pair_blocks (blocker_player_id, blocked_player_id)
  WHERE revoked_at IS NULL;

CREATE TRIGGER accounts_set_updated_at
BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER players_set_updated_at
BEFORE UPDATE ON players FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER rounds_set_updated_at
BEFORE UPDATE ON rounds FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER participants_set_updated_at
BEFORE UPDATE ON round_participants FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER abuse_reports_set_updated_at
BEFORE UPDATE ON abuse_reports FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER round_events_append_only
BEFORE UPDATE OR DELETE ON round_events FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER security_audits_append_only
BEFORE UPDATE OR DELETE ON security_audits FOR EACH ROW EXECUTE FUNCTION reject_mutation();

GRANT USAGE ON SCHEMA public TO zombio_app, zombio_audit_retention;
GRANT SELECT, INSERT ON security_audits TO zombio_app;
GRANT SELECT, DELETE ON security_audits TO zombio_audit_retention;

COMMENT ON TABLE proximity_evidence IS
  'Privacy-safe decision evidence only. Raw device positions live in Redis for the contract TTL and never enter PostgreSQL.';
COMMENT ON TABLE round_events IS
  'Append-only authoritative gameplay events retained for the contract round-event interval; payload domain rejects coordinate-shaped keys.';
COMMENT ON TABLE security_audits IS
  'Append-only redacted security decisions retained for 30 days; context domain rejects coordinate-shaped keys.';
