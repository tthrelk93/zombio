import type { Database } from '@zombio/database';

export type OfficePilotDatabaseCanary = Pick<
  Database,
  | 'account_deletion_verification_tokens'
  | 'admin_passkeys'
  | 'general_round_invitations'
  | 'maintenance_runs'
  | 'rounds'
>;
