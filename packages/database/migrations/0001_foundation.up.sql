CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE account_status AS ENUM ('active', 'suspended', 'deleted');
CREATE TYPE auth_provider AS ENUM ('password', 'apple', 'google');
CREATE TYPE device_platform AS ENUM ('ios', 'android');
CREATE TYPE round_status AS ENUM ('draft', 'scheduled', 'active', 'completed', 'cancelled');
CREATE TYPE join_policy AS ENUM ('open', 'invite');
CREATE TYPE participant_role AS ENUM ('survivor', 'zombie');
CREATE TYPE participant_status AS ENUM ('joined', 'active', 'eliminated', 'withdrawn', 'disqualified');
CREATE TYPE infection_status AS ENUM ('pending', 'reversed', 'completed', 'cancelled');
CREATE TYPE delivery_provider AS ENUM ('expo', 'development');
CREATE TYPE delivery_status AS ENUM ('pending', 'sent', 'delivered', 'failed', 'discarded');
CREATE TYPE report_status AS ENUM ('open', 'investigating', 'resolved', 'dismissed');

CREATE FUNCTION jsonb_contains_location_data(candidate jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
AS $$
DECLARE
  item record;
BEGIN
  IF candidate IS NULL THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(candidate) = 'object' THEN
    FOR item IN SELECT key, value FROM jsonb_each(candidate)
    LOOP
      IF lower(item.key) = ANY (ARRAY[
        'lat', 'latitude', 'latitudedegrees', 'lng', 'lon', 'longitude',
        'longitudedegrees', 'coordinate', 'coordinates', 'geohash', 'altitude',
        'bearing', 'heading', 'speed', 'accuracy', 'horizontalaccuracymeters'
      ]) OR jsonb_contains_location_data(item.value) THEN
        RETURN true;
      END IF;
    END LOOP;
  ELSIF jsonb_typeof(candidate) = 'array' THEN
    FOR item IN SELECT value FROM jsonb_array_elements(candidate)
    LOOP
      IF jsonb_contains_location_data(item.value) THEN
        RETURN true;
      END IF;
    END LOOP;
  END IF;
  RETURN false;
END;
$$;

CREATE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handle varchar(24) NOT NULL UNIQUE CHECK (handle ~ '^[a-z0-9_]{3,24}$'),
  display_name varchar(40) NOT NULL,
  email_hash bytea NOT NULL UNIQUE,
  password_hash text NOT NULL,
  status account_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);
CREATE TRIGGER accounts_set_updated_at BEFORE UPDATE ON accounts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE auth_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider auth_provider NOT NULL,
  provider_subject_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider, provider_subject_hash)
);

CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  refresh_token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expires_at > created_at)
);
CREATE INDEX auth_sessions_active_account_idx ON auth_sessions(account_id, expires_at)
WHERE revoked_at IS NULL;

CREATE TABLE devices (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform device_platform NOT NULL,
  push_token_ciphertext bytea NOT NULL,
  push_token_digest bytea NOT NULL UNIQUE,
  app_version varchar(50) NOT NULL,
  locale varchar(35) NOT NULL,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX devices_active_account_idx ON devices(account_id) WHERE disabled_at IS NULL;
CREATE TRIGGER devices_set_updated_at BEFORE UPDATE ON devices
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(100) NOT NULL,
  status round_status NOT NULL DEFAULT 'draft',
  join_policy join_policy NOT NULL DEFAULT 'open',
  proximity_distance_meters numeric(7,3) NOT NULL DEFAULT 9.144 CHECK (proximity_distance_meters > 0),
  infection_reversal_window_ms integer NOT NULL DEFAULT 60000 CHECK (infection_reversal_window_ms > 0),
  reversal_immunity_duration_ms integer NOT NULL DEFAULT 1800000 CHECK (reversal_immunity_duration_ms > 0),
  zombie_incubation_duration_ms integer NOT NULL DEFAULT 3600000 CHECK (zombie_incubation_duration_ms > 0),
  starts_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  winner_participant_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (ended_at IS NULL OR started_at IS NOT NULL),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX rounds_status_starts_idx ON rounds(status, starts_at);
CREATE TRIGGER rounds_set_updated_at BEFORE UPDATE ON rounds
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE round_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  role participant_role NOT NULL DEFAULT 'survivor',
  status participant_status NOT NULL DEFAULT 'joined',
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  activated_at timestamptz,
  infected_at timestamptz,
  can_infect_at timestamptz,
  immune_until timestamptz,
  eliminated_at timestamptz,
  last_location_sample_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (round_id, account_id),
  UNIQUE (round_id, id),
  CHECK (role = 'zombie' OR can_infect_at IS NULL),
  CHECK (infected_at IS NULL OR can_infect_at IS NULL OR can_infect_at >= infected_at)
);
CREATE INDEX round_participants_active_role_idx ON round_participants(round_id, role)
WHERE status = 'active';
CREATE INDEX round_participants_account_idx ON round_participants(account_id, joined_at DESC);
CREATE TRIGGER round_participants_set_updated_at BEFORE UPDATE ON round_participants
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE rounds ADD CONSTRAINT rounds_winner_fk
FOREIGN KEY (id, winner_participant_id) REFERENCES round_participants(round_id, id)
DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE proximity_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  actor_participant_id uuid NOT NULL,
  target_participant_id uuid NOT NULL,
  token_digest bytea NOT NULL UNIQUE,
  evidence_version integer NOT NULL CHECK (evidence_version > 0),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  FOREIGN KEY (round_id, actor_participant_id) REFERENCES round_participants(round_id, id),
  FOREIGN KEY (round_id, target_participant_id) REFERENCES round_participants(round_id, id),
  CHECK (actor_participant_id <> target_participant_id),
  CHECK (expires_at > issued_at),
  CHECK (consumed_at IS NULL OR consumed_at >= issued_at)
);
CREATE INDEX proximity_grants_expiry_idx ON proximity_grants(expires_at) WHERE consumed_at IS NULL;

CREATE TABLE infections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  attacker_participant_id uuid NOT NULL,
  target_participant_id uuid NOT NULL,
  proximity_grant_id uuid NOT NULL UNIQUE REFERENCES proximity_grants(id),
  status infection_status NOT NULL DEFAULT 'pending',
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reversal_deadline_at timestamptz NOT NULL,
  resolved_at timestamptz,
  immune_until timestamptz,
  can_infect_at timestamptz,
  resolution_reason varchar(100),
  command_id uuid NOT NULL UNIQUE,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (round_id, attacker_participant_id) REFERENCES round_participants(round_id, id),
  FOREIGN KEY (round_id, target_participant_id) REFERENCES round_participants(round_id, id),
  CHECK (attacker_participant_id <> target_participant_id),
  CHECK (reversal_deadline_at > attempted_at),
  CHECK ((status = 'pending') = (resolved_at IS NULL)),
  CHECK (status <> 'reversed' OR immune_until IS NOT NULL),
  CHECK (status <> 'completed' OR can_infect_at IS NOT NULL)
);
CREATE UNIQUE INDEX infections_one_pending_target_idx
ON infections(round_id, target_participant_id) WHERE status = 'pending';
CREATE INDEX infections_pending_deadline_idx ON infections(reversal_deadline_at)
WHERE status = 'pending';
CREATE INDEX infections_round_timeline_idx ON infections(round_id, attempted_at, id);

CREATE TABLE round_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  event_type varchar(100) NOT NULL,
  aggregate_type varchar(50) NOT NULL,
  aggregate_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (NOT jsonb_contains_location_data(data))
);
CREATE INDEX round_events_stream_idx ON round_events(round_id, id);

CREATE TABLE idempotency_keys (
  key uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  route varchar(150) NOT NULL,
  request_hash bytea NOT NULL,
  response_status integer CHECK (response_status BETWEEN 100 AND 599),
  response_body jsonb CHECK (NOT jsonb_contains_location_data(response_body)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX idempotency_keys_expiry_idx ON idempotency_keys(expires_at);

CREATE TABLE notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id uuid REFERENCES devices(id) ON DELETE SET NULL,
  template_key varchar(100) NOT NULL,
  template_data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (NOT jsonb_contains_location_data(template_data)),
  provider delivery_provider NOT NULL,
  status delivery_status NOT NULL DEFAULT 'pending',
  provider_message_id varchar(255),
  failure_code varchar(100),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz
);
CREATE INDEX notification_deliveries_work_idx
ON notification_deliveries(status, next_attempt_at, created_at) WHERE status IN ('pending', 'failed');

CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic varchar(100) NOT NULL,
  aggregate_id uuid,
  payload jsonb NOT NULL CHECK (NOT jsonb_contains_location_data(payload)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claimed_at timestamptz,
  published_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0)
);
CREATE INDEX outbox_events_work_idx ON outbox_events(available_at, created_at)
WHERE published_at IS NULL;

CREATE TABLE abuse_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  reported_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  round_id uuid REFERENCES rounds(id) ON DELETE SET NULL,
  category varchar(50) NOT NULL,
  description varchar(2000) NOT NULL,
  status report_status NOT NULL DEFAULT 'open',
  assigned_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  CHECK (reported_account_id IS NULL OR reporter_account_id <> reported_account_id)
);
CREATE INDEX abuse_reports_queue_idx ON abuse_reports(status, created_at);

CREATE TABLE player_blocks (
  blocker_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  blocked_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (blocker_account_id, blocked_account_id),
  CHECK (blocker_account_id <> blocked_account_id)
);

CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid REFERENCES abuse_reports(id) ON DELETE SET NULL,
  actor_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  target_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  action varchar(100) NOT NULL,
  reason varchar(500) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (NOT jsonb_contains_location_data(metadata)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  action varchar(100) NOT NULL,
  target_type varchar(50) NOT NULL,
  target_id uuid,
  request_id varchar(100) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (NOT jsonb_contains_location_data(metadata)),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > occurred_at)
);
CREATE INDEX audit_events_target_idx ON audit_events(target_type, target_id, occurred_at DESC);
CREATE INDEX audit_events_expiry_idx ON audit_events(expires_at);

CREATE VIEW admin_round_summaries AS
SELECT
  rounds.id AS round_id,
  rounds.name,
  rounds.status,
  rounds.starts_at,
  rounds.ended_at,
  count(round_participants.id)::integer AS participants,
  count(*) FILTER (WHERE round_participants.role = 'survivor' AND round_participants.status = 'active')::integer AS survivors,
  count(*) FILTER (WHERE round_participants.role = 'zombie' AND round_participants.status = 'active')::integer AS zombies,
  (SELECT count(*)::integer FROM infections WHERE infections.round_id = rounds.id AND infections.status = 'pending') AS pending_infections
FROM rounds
LEFT JOIN round_participants ON round_participants.round_id = rounds.id
GROUP BY rounds.id;

CREATE FUNCTION prune_expired_operational_data(reference_time timestamptz DEFAULT clock_timestamp())
RETURNS TABLE(category text, deleted_count bigint)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY WITH removed AS (
    DELETE FROM proximity_grants WHERE expires_at < reference_time - interval '90 seconds' RETURNING 1
  ) SELECT 'proximity_grants', count(*) FROM removed;
  RETURN QUERY WITH removed AS (
    DELETE FROM idempotency_keys WHERE expires_at < reference_time RETURNING 1
  ) SELECT 'idempotency_keys', count(*) FROM removed;
  RETURN QUERY WITH removed AS (
    DELETE FROM audit_events WHERE expires_at < reference_time RETURNING 1
  ) SELECT 'audit_events', count(*) FROM removed;
  RETURN QUERY WITH removed AS (
    DELETE FROM outbox_events WHERE published_at < reference_time - interval '7 days' RETURNING 1
  ) SELECT 'outbox_events', count(*) FROM removed;
  RETURN QUERY WITH removed AS (
    DELETE FROM notification_deliveries WHERE created_at < reference_time - interval '30 days' RETURNING 1
  ) SELECT 'notification_deliveries', count(*) FROM removed;
END;
$$;
