import type { ColumnType, Generated } from 'kysely';

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type NullableTimestamp = ColumnType<
  Date | null,
  Date | string | null | undefined,
  Date | string | null
>;

export interface AccountsTable {
  id: Generated<string>;
  handle: string;
  display_name: string;
  email_hash: Uint8Array;
  password_hash: string;
  status: 'active' | 'suspended' | 'deleted';
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
  deleted_at: NullableTimestamp;
}

export interface AuthIdentitiesTable {
  id: Generated<string>;
  account_id: string;
  provider: 'password' | 'apple' | 'google';
  provider_subject_hash: Uint8Array;
  created_at: Generated<Timestamp>;
}

export interface AuthSessionsTable {
  id: Generated<string>;
  account_id: string;
  refresh_token_hash: Uint8Array;
  expires_at: Timestamp;
  revoked_at: NullableTimestamp;
  created_at: Generated<Timestamp>;
}

export interface DevicesTable {
  id: string;
  account_id: string;
  platform: 'ios' | 'android';
  push_token_ciphertext: Uint8Array;
  push_token_digest: Uint8Array;
  app_version: string;
  locale: string;
  disabled_at: NullableTimestamp;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface RoundsTable {
  id: Generated<string>;
  name: string;
  status: 'draft' | 'scheduled' | 'active' | 'completed' | 'cancelled';
  join_policy: 'open' | 'invite';
  proximity_distance_meters: string;
  infection_reversal_window_ms: number;
  reversal_immunity_duration_ms: number;
  zombie_incubation_duration_ms: number;
  starts_at: NullableTimestamp;
  started_at: NullableTimestamp;
  ended_at: NullableTimestamp;
  winner_participant_id: string | null;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface RoundParticipantsTable {
  id: Generated<string>;
  round_id: string;
  account_id: string;
  role: 'survivor' | 'zombie';
  status: 'joined' | 'active' | 'eliminated' | 'withdrawn' | 'disqualified';
  joined_at: Generated<Timestamp>;
  activated_at: NullableTimestamp;
  infected_at: NullableTimestamp;
  can_infect_at: NullableTimestamp;
  immune_until: NullableTimestamp;
  eliminated_at: NullableTimestamp;
  last_location_sample_at: NullableTimestamp;
  version: Generated<number>;
  updated_at: Generated<Timestamp>;
}

export interface ProximityGrantsTable {
  id: Generated<string>;
  round_id: string;
  actor_participant_id: string;
  target_participant_id: string;
  token_digest: Uint8Array;
  evidence_version: number;
  issued_at: Generated<Timestamp>;
  expires_at: Timestamp;
  consumed_at: NullableTimestamp;
}

export interface InfectionsTable {
  id: Generated<string>;
  round_id: string;
  attacker_participant_id: string;
  target_participant_id: string;
  proximity_grant_id: string;
  status: 'pending' | 'reversed' | 'completed' | 'cancelled';
  attempted_at: Generated<Timestamp>;
  reversal_deadline_at: Timestamp;
  resolved_at: NullableTimestamp;
  immune_until: NullableTimestamp;
  can_infect_at: NullableTimestamp;
  resolution_reason: string | null;
  command_id: string;
  version: Generated<number>;
}

export interface RoundEventsTable {
  id: Generated<number>;
  round_id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  occurred_at: Generated<Timestamp>;
  data: JsonValue;
}

export interface IdempotencyKeysTable {
  key: string;
  account_id: string;
  route: string;
  request_hash: Uint8Array;
  response_status: number | null;
  response_body: JsonValue | null;
  created_at: Generated<Timestamp>;
  expires_at: Timestamp;
}

export interface NotificationDeliveriesTable {
  id: Generated<string>;
  account_id: string;
  device_id: string | null;
  template_key: string;
  template_data: JsonValue;
  provider: 'expo' | 'development';
  status: 'pending' | 'sent' | 'delivered' | 'failed' | 'discarded';
  provider_message_id: string | null;
  failure_code: string | null;
  attempt_count: Generated<number>;
  next_attempt_at: NullableTimestamp;
  created_at: Generated<Timestamp>;
  sent_at: NullableTimestamp;
}

export interface OutboxEventsTable {
  id: Generated<string>;
  topic: string;
  aggregate_id: string | null;
  payload: JsonValue;
  created_at: Generated<Timestamp>;
  available_at: Generated<Timestamp>;
  claimed_at: NullableTimestamp;
  published_at: NullableTimestamp;
  attempt_count: Generated<number>;
}

export interface AbuseReportsTable {
  id: Generated<string>;
  reporter_account_id: string;
  reported_account_id: string | null;
  round_id: string | null;
  category: string;
  description: string;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  assigned_account_id: string | null;
  created_at: Generated<Timestamp>;
  resolved_at: NullableTimestamp;
}

export interface PlayerBlocksTable {
  blocker_account_id: string;
  blocked_account_id: string;
  created_at: Generated<Timestamp>;
}

export interface ModerationActionsTable {
  id: Generated<string>;
  report_id: string | null;
  actor_account_id: string;
  target_account_id: string | null;
  action: string;
  reason: string;
  metadata: JsonValue;
  created_at: Generated<Timestamp>;
}

export interface AuditEventsTable {
  id: Generated<string>;
  actor_account_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  request_id: string;
  metadata: JsonValue;
  occurred_at: Generated<Timestamp>;
  expires_at: Timestamp;
}

export interface Database {
  accounts: AccountsTable;
  auth_identities: AuthIdentitiesTable;
  auth_sessions: AuthSessionsTable;
  devices: DevicesTable;
  rounds: RoundsTable;
  round_participants: RoundParticipantsTable;
  proximity_grants: ProximityGrantsTable;
  infections: InfectionsTable;
  round_events: RoundEventsTable;
  idempotency_keys: IdempotencyKeysTable;
  notification_deliveries: NotificationDeliveriesTable;
  outbox_events: OutboxEventsTable;
  abuse_reports: AbuseReportsTable;
  player_blocks: PlayerBlocksTable;
  moderation_actions: ModerationActionsTable;
  audit_events: AuditEventsTable;
}
