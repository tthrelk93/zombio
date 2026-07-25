export type IncidentCategory =
  | 'harassment'
  | 'unsafe_behavior'
  | 'cheating'
  | 'inappropriate_name'
  | 'other';

export interface IncidentReportRecord {
  readonly reportId: string;
  readonly receivedAt: Date;
  readonly replayed: boolean;
}

export interface SafetyBlockRecord {
  readonly blockId: string;
  readonly effectiveAt: Date;
  readonly created: boolean;
}

export interface AdminEnforcementRecord {
  readonly enforcementId: string;
  readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
  readonly createdAt: Date;
}

export interface ProximitySafetyRepositoryPort {
  createIncidentReport(input: {
    readonly reporterAccountId: string;
    readonly reporterPlayerId: string;
    readonly reportedPlayerId: string;
    readonly roundId: string | null;
    readonly category: IncidentCategory;
    readonly description: string;
    readonly idempotencyKey: string;
    readonly receivedAt: Date;
  }): Promise<IncidentReportRecord>;
  createSafetyBlock(input: {
    readonly reporterPlayerId: string;
    readonly blockedPlayerId: string;
    readonly requestId: string;
    readonly effectiveAt: Date;
  }): Promise<SafetyBlockRecord>;
  hasCoEnrollmentExclusion(firstPlayerId: string, secondPlayerId: string): Promise<boolean>;
  applyAdminEnforcement(input: {
    readonly adminAccountId: string;
    readonly playerId: string;
    readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
    readonly reason: string;
    readonly requestId: string;
    readonly occurredAt: Date;
  }): Promise<AdminEnforcementRecord>;
}

export interface SafetyForfeitSignalSink {
  emit(input: {
    readonly participantPlayerId: string;
    readonly reason: 'safety_block';
    readonly occurredAt: Date;
  }): Promise<void>;
}

export interface SafetyClock {
  now(): Date;
}
