import type { ColumnType, Generated } from 'kysely';
import type {
  AccountStatus,
  AdultEligibilityStatus,
  InfectionStatus,
  ParticipantState,
  Platform,
  RoundStatus,
  WinningSide,
} from '@zombio/contracts';

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type ImmutableTimestamp = ColumnType<Date, Date | string, never>;
type Json = null | boolean | number | string | Json[] | { readonly [key: string]: Json };
type ProximitySource = 'simulated' | 'device_gps';
type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'discarded';
type AbuseReportStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed';
type AuditOutcome = 'accepted' | 'rejected' | 'failed';
type ConsentKind = 'terms' | 'privacy' | 'location_processing';
type ForfeitReason = 'player_request' | 'safety' | 'connectivity';
type DeletionRequestSource = 'authenticated' | 'public_verified';
type MaintenanceOutcome = 'running' | 'completed' | 'failed';
type PasskeyChallengePurpose = 'registration' | 'authentication';

export interface AccountsTable {
  id: Generated<string>;
  email: string;
  password_hash: string;
  status: Generated<AccountStatus>;
  created_at: Generated<ImmutableTimestamp>;
  updated_at: Generated<Timestamp>;
  deleted_at: Timestamp | null;
}

export interface AccountConsentsTable {
  id: Generated<string>;
  account_id: string;
  terms_version: string;
  privacy_version: string;
  location_processing_accepted_at: ImmutableTimestamp;
  recorded_at: Generated<ImmutableTimestamp>;
}

export interface ConsentWithdrawalsTable {
  id: Generated<string>;
  account_id: string;
  consent: ConsentKind;
  reason: string | null;
  idempotency_key: string;
  withdrawn_at: ImmutableTimestamp;
}

export interface AdultEligibilityDecisionsTable {
  id: Generated<string>;
  account_id: string;
  status: AdultEligibilityStatus;
  policy_version: string;
  attested_at: ImmutableTimestamp;
  recorded_at: Generated<ImmutableTimestamp>;
}

export interface PlayersTable {
  id: Generated<string>;
  account_id: string;
  display_name: string;
  created_at: Generated<ImmutableTimestamp>;
  updated_at: Generated<Timestamp>;
}

export interface DevicesTable {
  id: string;
  account_id: string;
  platform: Platform;
  push_token_ciphertext: Uint8Array;
  push_token_hash: Uint8Array;
  app_version: string;
  locale: string;
  time_zone: string;
  registered_at: Generated<ImmutableTimestamp>;
  last_seen_at: Timestamp;
  revoked_at: Timestamp | null;
}

export interface AuthSessionsTable {
  id: Generated<string>;
  account_id: string;
  device_id: string;
  refresh_token_hash: Uint8Array;
  issued_at: Generated<ImmutableTimestamp>;
  expires_at: Timestamp;
  revoked_at: Timestamp | null;
  last_used_at: Timestamp | null;
}

export interface RoundsTable {
  id: Generated<string>;
  name: string;
  status: Generated<RoundStatus>;
  starts_at: Timestamp;
  ended_at: Timestamp | null;
  winner_player_id: string | null;
  winning_side: WinningSide | null;
  safety_ends_at: Timestamp | null;
  final_stand_started_at: Timestamp | null;
  final_stand_ends_at: Timestamp | null;
  final_stand_survivor_player_id: string | null;
  event_revision: Generated<number>;
  created_at: Generated<ImmutableTimestamp>;
  updated_at: Generated<Timestamp>;
}

export interface RoundParticipantsTable {
  id: Generated<string>;
  round_id: string;
  player_id: string;
  state: Generated<ParticipantState>;
  joined_at: Generated<ImmutableTimestamp>;
  infected_at: Timestamp | null;
  immunity_ends_at: Timestamp | null;
  incubation_ends_at: Timestamp | null;
  revision: Generated<number>;
  updated_at: Generated<Timestamp>;
}

export interface RoundForfeitsTable {
  id: Generated<string>;
  participant_id: string;
  reason: ForfeitReason;
  idempotency_key: string;
  forfeited_at: Generated<ImmutableTimestamp>;
}

export interface PlayerPairBlocksTable {
  id: Generated<string>;
  blocker_player_id: string;
  blocked_player_id: string;
  idempotency_key: string;
  created_at: Generated<ImmutableTimestamp>;
  revoked_at: Timestamp | null;
}

export interface ProximityEvidenceTable {
  id: Generated<string>;
  opaque_token_hash: Uint8Array;
  round_id: string;
  attacker_participant_id: string;
  target_participant_id: string;
  source: ProximitySource;
  verified_within_threshold: boolean;
  observed_at: ImmutableTimestamp;
  expires_at: ImmutableTimestamp;
  consumed_at: Timestamp | null;
}

export interface InfectionAttemptsTable {
  id: Generated<string>;
  round_id: string;
  attacker_participant_id: string;
  target_participant_id: string;
  proximity_evidence_id: string;
  status: Generated<InfectionStatus>;
  attempted_at: Timestamp;
  reversal_deadline: Timestamp;
  reversed_at: Timestamp | null;
  confirmed_at: Timestamp | null;
  canceled_at: Timestamp | null;
  created_by_idempotency_key: string;
}

export interface RoundEventsTable {
  id: Generated<string>;
  round_id: string;
  revision: number;
  event_type: string;
  actor_participant_id: string | null;
  subject_participant_id: string | null;
  infection_attempt_id: string | null;
  occurred_at: ImmutableTimestamp;
  payload: Generated<Json>;
  request_id: string | null;
}

export interface IdempotencyRecordsTable {
  account_id: string;
  scope: string;
  idempotency_key: string;
  request_hash: Uint8Array;
  response_status: number | null;
  response_body: Json | null;
  created_at: Generated<ImmutableTimestamp>;
  expires_at: ImmutableTimestamp;
}

export interface NotificationOutboxTable {
  id: Generated<string>;
  device_id: string;
  notification_type: string;
  payload: Json;
  available_at: Generated<Timestamp>;
  expires_at: ImmutableTimestamp;
  attempt_count: Generated<number>;
  locked_at: Timestamp | null;
  created_at: Generated<ImmutableTimestamp>;
}

export interface NotificationDeliveriesTable {
  id: Generated<string>;
  outbox_id: string;
  status: DeliveryStatus;
  provider_message_id: string | null;
  provider_error_code: string | null;
  attempted_at: Generated<ImmutableTimestamp>;
}

export interface AbuseReportsTable {
  id: Generated<string>;
  reporter_player_id: string;
  reported_player_id: string;
  round_id: string | null;
  category: string;
  description: string;
  status: Generated<AbuseReportStatus>;
  created_at: Generated<ImmutableTimestamp>;
  updated_at: Generated<Timestamp>;
  resolved_at: Timestamp | null;
}

export interface ModerationActionsTable {
  id: Generated<string>;
  report_id: string | null;
  player_id: string;
  admin_account_id: string;
  action: string;
  reason: string;
  created_at: Generated<ImmutableTimestamp>;
}

export interface SecurityAuditsTable {
  id: Generated<string>;
  occurred_at: Generated<ImmutableTimestamp>;
  actor_type: string;
  actor_id: string | null;
  action: string;
  subject_type: string;
  subject_id: string | null;
  request_id: string | null;
  outcome: AuditOutcome;
  redacted_context: Generated<Json>;
}

export interface AccountDeletionRequestsTable {
  id: Generated<string>;
  account_id: string;
  requested_at: Generated<ImmutableTimestamp>;
  effective_at: ImmutableTimestamp;
  canceled_at: Timestamp | null;
  completed_at: Timestamp | null;
  source: Generated<DeletionRequestSource>;
  attempt_count: Generated<number>;
  last_attempt_at: Timestamp | null;
  completion_counts: Generated<Json>;
}

export interface GeneralRoundInvitationsTable {
  id: Generated<string>;
  round_id: string;
  code_hash: Uint8Array;
  maximum_uses: number;
  use_count: Generated<number>;
  expires_at: Timestamp;
  revoked_at: Timestamp | null;
  revoked_reason: string | null;
  created_by_account_id: string;
  idempotency_key: string;
  created_at: Generated<ImmutableTimestamp>;
}

export interface GeneralRoundInvitationUsesTable {
  invitation_id: string;
  player_id: string;
  used_at: Generated<ImmutableTimestamp>;
}

export interface AdminPasskeysTable {
  id: Generated<string>;
  account_id: string;
  credential_id: Uint8Array;
  public_key: Uint8Array;
  signature_counter: Generated<number>;
  transports: Generated<string[]>;
  device_type: string;
  backed_up: boolean;
  name: string;
  created_at: Generated<ImmutableTimestamp>;
  last_used_at: Timestamp | null;
  revoked_at: Timestamp | null;
}

export interface AdminPasskeyChallengesTable {
  id: Generated<string>;
  account_id: string;
  challenge_hash: Uint8Array;
  purpose: PasskeyChallengePurpose;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  created_at: Generated<ImmutableTimestamp>;
}

export interface AdminBootstrapSecretsTable {
  id: Generated<string>;
  secret_hash: Uint8Array;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  created_at: Generated<ImmutableTimestamp>;
}

export interface AccountDeletionVerificationTokensTable {
  id: Generated<string>;
  account_id: string;
  token_hash: Uint8Array;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  created_at: Generated<ImmutableTimestamp>;
}

export interface MaintenanceRunsTable {
  id: Generated<string>;
  command: string;
  outcome: Generated<MaintenanceOutcome>;
  started_at: Generated<ImmutableTimestamp>;
  completed_at: Timestamp | null;
  affected_counts: Generated<Json>;
  failure_code: string | null;
}

export interface SchemaMigrationsTable {
  id: string;
  applied_at: Generated<ImmutableTimestamp>;
}

export interface Database {
  accounts: AccountsTable;
  account_consents: AccountConsentsTable;
  adult_eligibility_decisions: AdultEligibilityDecisionsTable;
  account_deletion_requests: AccountDeletionRequestsTable;
  account_deletion_verification_tokens: AccountDeletionVerificationTokensTable;
  admin_bootstrap_secrets: AdminBootstrapSecretsTable;
  admin_passkey_challenges: AdminPasskeyChallengesTable;
  admin_passkeys: AdminPasskeysTable;
  abuse_reports: AbuseReportsTable;
  auth_sessions: AuthSessionsTable;
  consent_withdrawals: ConsentWithdrawalsTable;
  players: PlayersTable;
  player_pair_blocks: PlayerPairBlocksTable;
  devices: DevicesTable;
  idempotency_records: IdempotencyRecordsTable;
  general_round_invitation_uses: GeneralRoundInvitationUsesTable;
  general_round_invitations: GeneralRoundInvitationsTable;
  maintenance_runs: MaintenanceRunsTable;
  rounds: RoundsTable;
  round_participants: RoundParticipantsTable;
  round_forfeits: RoundForfeitsTable;
  proximity_evidence: ProximityEvidenceTable;
  infection_attempts: InfectionAttemptsTable;
  round_events: RoundEventsTable;
  moderation_actions: ModerationActionsTable;
  notification_deliveries: NotificationDeliveriesTable;
  notification_outbox: NotificationOutboxTable;
  schema_migrations: SchemaMigrationsTable;
  security_audits: SecurityAuditsTable;
}
