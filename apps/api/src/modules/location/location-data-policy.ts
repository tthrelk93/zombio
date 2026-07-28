import type pg from 'pg';

export interface LocationAuthority {
  accountPlayerIds(accountId: string): Promise<readonly string[]>;
  mayTrack(roundId: string, playerId: string): Promise<boolean>;
}

export interface LocationPolicyStore {
  deletePlayer(playerId: string): Promise<void>;
  deleteRound(roundId: string, playerId: string): Promise<void>;
  reconcile(
    retain: (record: { readonly playerId: string; readonly roundId: string }) => Promise<boolean>,
  ): Promise<number>;
}

export interface LocationPolicyMutation {
  readonly kind: 'applied' | 'duplicate' | 'rejected';
  readonly state: {
    readonly id: string;
    readonly status: 'scheduled' | 'active' | 'completed' | 'canceled';
    readonly participants: readonly {
      readonly forfeitedAt: number | null;
      readonly playerId: string;
    }[];
  } | null;
}

export class PostgresLocationAuthority implements LocationAuthority {
  constructor(
    private readonly pool: pg.Pool,
    private readonly currentConsent: {
      readonly privacyVersion: string;
      readonly termsVersion: string;
    },
  ) {}

  async accountPlayerIds(accountId: string): Promise<readonly string[]> {
    const result = await this.pool.query<{ id: string }>(
      'SELECT id FROM players WHERE account_id = $1 ORDER BY id',
      [accountId],
    );
    return result.rows.map(({ id }) => id);
  }

  async mayTrack(roundId: string, playerId: string): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT participant.id
         FROM round_participants participant
         JOIN rounds round_record ON round_record.id = participant.round_id
         JOIN players player_record ON player_record.id = participant.player_id
         JOIN accounts account_record ON account_record.id = player_record.account_id
         JOIN LATERAL (
           SELECT consent_record.terms_version,
                  consent_record.privacy_version,
                  consent_record.recorded_at
             FROM account_consents consent_record
            WHERE consent_record.account_id = account_record.id
         ORDER BY consent_record.recorded_at DESC, consent_record.id DESC
            LIMIT 1
         ) current_consent ON true
    LEFT JOIN round_forfeits forfeit_record ON forfeit_record.participant_id = participant.id
        WHERE participant.round_id = $1
          AND participant.player_id = $2
          AND round_record.status = 'active'
          AND account_record.status = 'active'
          AND current_consent.terms_version = $3
          AND current_consent.privacy_version = $4
          AND forfeit_record.id IS NULL
          AND NOT EXISTS (
            SELECT 1
              FROM consent_withdrawals withdrawal
             WHERE withdrawal.account_id = account_record.id
               AND withdrawal.withdrawn_at >= current_consent.recorded_at
          )`,
      [roundId, playerId, this.currentConsent.termsVersion, this.currentConsent.privacyVersion],
    );
    return result.rowCount === 1;
  }
}

export class LocationDataPolicy {
  constructor(
    private readonly store: LocationPolicyStore,
    private readonly authority: LocationAuthority,
  ) {}

  mayTrack(roundId: string, playerId: string): Promise<boolean> {
    return this.authority.mayTrack(roundId, playerId);
  }

  async deleteAccount(accountId: string): Promise<void> {
    const playerIds = await this.authority.accountPlayerIds(accountId);
    await Promise.all(playerIds.map((playerId) => this.store.deletePlayer(playerId)));
  }

  deletePlayer(playerId: string): Promise<void> {
    return this.store.deletePlayer(playerId);
  }

  deleteRound(roundId: string, playerId: string): Promise<void> {
    return this.store.deleteRound(roundId, playerId);
  }

  reconcile(): Promise<number> {
    return this.store.reconcile(({ roundId, playerId }) =>
      this.authority.mayTrack(roundId, playerId),
    );
  }

  async afterMutation(mutation: LocationPolicyMutation): Promise<void> {
    const state = mutation.state;
    if (state === null || mutation.kind === 'rejected') return;
    const terminal = state.status === 'completed' || state.status === 'canceled';
    const players = state.participants.filter(
      (participant) => terminal || participant.forfeitedAt !== null,
    );
    await Promise.all(players.map(({ playerId }) => this.store.deleteRound(state.id, playerId)));
  }
}
