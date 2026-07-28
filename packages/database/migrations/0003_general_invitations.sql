CREATE TABLE general_round_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  code_hash bytea NOT NULL UNIQUE,
  maximum_uses integer NOT NULL,
  use_count integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text,
  created_by_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (round_id, created_by_account_id, idempotency_key),
  CHECK (octet_length(code_hash) = 32),
  CHECK (maximum_uses BETWEEN 1 AND 25),
  CHECK (use_count BETWEEN 0 AND maximum_uses),
  CHECK (expires_at > created_at),
  CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CHECK (revoked_reason IS NULL OR char_length(revoked_reason) BETWEEN 1 AND 500)
);

CREATE TABLE general_round_invitation_uses (
  invitation_id uuid NOT NULL REFERENCES general_round_invitations(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  used_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (invitation_id, player_id)
);

CREATE INDEX general_round_invitations_round_idx
  ON general_round_invitations (round_id, expires_at);

COMMENT ON COLUMN general_round_invitations.code_hash IS
  'SHA-256 hash of the one-time-disclosed invite code. Plaintext invite codes are never stored.';
