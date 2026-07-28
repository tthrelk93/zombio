CREATE TYPE passkey_challenge_purpose AS ENUM ('registration', 'authentication');

CREATE TABLE admin_passkeys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  credential_id bytea NOT NULL UNIQUE,
  public_key bytea NOT NULL,
  signature_counter bigint NOT NULL DEFAULT 0,
  transports text[] NOT NULL DEFAULT '{}',
  device_type text NOT NULL,
  backed_up boolean NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  CHECK (signature_counter >= 0),
  CHECK (char_length(name) BETWEEN 1 AND 100),
  CHECK (octet_length(credential_id) BETWEEN 16 AND 1024),
  CHECK (octet_length(public_key) BETWEEN 32 AND 4096)
);

CREATE TABLE admin_passkey_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  challenge_hash bytea NOT NULL UNIQUE,
  purpose passkey_challenge_purpose NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (octet_length(challenge_hash) = 32),
  CHECK (expires_at > created_at),
  CHECK (used_at IS NULL OR used_at >= created_at)
);

CREATE TABLE admin_bootstrap_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  secret_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (octet_length(secret_hash) = 32),
  CHECK (expires_at > created_at),
  CHECK (used_at IS NULL OR used_at >= created_at)
);

CREATE INDEX admin_passkeys_account_idx ON admin_passkeys (account_id) WHERE revoked_at IS NULL;
CREATE INDEX admin_passkey_challenges_expiry_idx ON admin_passkey_challenges (expires_at);
