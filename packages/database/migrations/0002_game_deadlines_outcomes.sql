CREATE TYPE winning_side AS ENUM ('humans', 'zombies');

ALTER TABLE rounds
  ADD COLUMN safety_ends_at timestamptz,
  ADD COLUMN final_stand_started_at timestamptz,
  ADD COLUMN final_stand_ends_at timestamptz,
  ADD COLUMN final_stand_survivor_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  ADD COLUMN winning_side winning_side;

ALTER TABLE rounds
  ADD CONSTRAINT rounds_safety_deadline_valid CHECK (
    safety_ends_at IS NULL OR (
      safety_ends_at > starts_at
      AND safety_ends_at <= starts_at + interval '8 hours'
    )
  ),
  ADD CONSTRAINT rounds_final_stand_deadline_valid CHECK (
    (
      final_stand_started_at IS NULL
      AND final_stand_ends_at IS NULL
      AND final_stand_survivor_player_id IS NULL
    )
    OR (
      final_stand_started_at IS NOT NULL
      AND final_stand_ends_at = final_stand_started_at + interval '30 minutes'
      AND final_stand_survivor_player_id IS NOT NULL
    )
  ),
  ADD CONSTRAINT rounds_winning_side_terminal CHECK (
    winning_side IS NULL OR status = 'completed'
  ),
  ADD CONSTRAINT rounds_individual_winner_is_human CHECK (
    winner_player_id IS NULL OR winning_side IS NULL OR winning_side = 'humans'
  );

CREATE INDEX rounds_safety_deadline_idx
  ON rounds (safety_ends_at)
  WHERE status = 'active' AND safety_ends_at IS NOT NULL;

CREATE INDEX rounds_final_stand_deadline_idx
  ON rounds (final_stand_ends_at)
  WHERE status = 'active' AND final_stand_ends_at IS NOT NULL;

COMMENT ON COLUMN rounds.safety_ends_at IS
  'Operator-selected outer cutoff, at most eight hours after start. The authoritative service cancels unresolved rounds at this time.';
COMMENT ON COLUMN rounds.final_stand_ends_at IS
  'Server deadline exactly 30 minutes after the final stand starts. Pending pre-deadline infections retain their full reversal window.';
