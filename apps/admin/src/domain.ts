export type AdminRole = 'administrator';

export interface AdminIdentity {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: AdminRole;
}

export interface AdminSession {
  readonly accessToken: string;
  readonly accessExpiresAt: string;
  readonly administrator: AdminIdentity;
  readonly elevation?: AdminElevation;
}

export interface AdminElevation {
  readonly amr: readonly ['pwd', 'webauthn'];
  readonly expiresAt: string;
  readonly issuedAt: string;
  readonly token: string;
}

export type RoundEnvironment = 'development' | 'production';
export type RoundStatus = 'scheduled' | 'active' | 'completed' | 'canceled';

export interface AdminRound {
  readonly id: string;
  readonly name: string;
  readonly status: RoundStatus;
  readonly environment: RoundEnvironment;
  readonly startsAt: string;
  readonly endedAt: string | null;
  readonly participantCount: number;
  readonly survivorCount: number;
  readonly zombieCount: number;
  readonly simulatedParticipantCount: number;
  readonly eventRevision: number;
}

export interface RoundInvite {
  readonly id: string;
  readonly roundId: string;
  readonly label: string;
  readonly code: string;
  readonly uses: number;
  readonly maxUses: number | null;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

export interface GeneralInvite {
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly id: string;
  readonly maximumUses: number;
  readonly revokedAt: string | null;
  readonly roundId: string;
  readonly useCount: number;
}

export interface GeneralInviteCreated extends GeneralInvite {
  readonly code: string;
  readonly shareUrl: string;
}

export interface RoundReadiness {
  readonly eligible: number;
  readonly forfeited: number;
  readonly joined: number;
  readonly pushReady: number;
  readonly total: number;
}

export type ParticipantState =
  'survivor' | 'infection_pending' | 'zombie_incubating' | 'zombie_active' | 'forfeited';

export interface SimulatedParticipant {
  readonly id: string;
  readonly displayName: string;
  readonly state: ParticipantState;
  readonly zone: string;
  readonly lastMovedAt: string | null;
  readonly simulated: true;
}

export interface SimulationState {
  readonly roundId: string;
  readonly now: string;
  readonly seed: number;
  readonly participants: readonly SimulatedParticipant[];
}

export type IncidentStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed';

export interface Incident {
  readonly id: string;
  readonly reporterPlayerId: string;
  readonly reporterLabel: string;
  readonly reportedPlayerId: string;
  readonly reportedLabel: string;
  readonly roundId: string | null;
  readonly category: 'harassment' | 'unsafe_behavior' | 'cheating' | 'inappropriate_name' | 'other';
  readonly description: string;
  readonly status: IncidentStatus;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
}

export interface RedactedRoundEvent {
  readonly id: string;
  readonly occurredAt: string;
  readonly revision: number;
  readonly category: string;
  readonly summary: string;
  readonly actorLabel: string | null;
  readonly subjectLabel: string | null;
  readonly locationDetail: 'redacted';
}

export interface AuditEvent {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorType: 'account' | 'admin' | 'service';
  readonly action: string;
  readonly subjectType: string;
  readonly outcome: 'accepted' | 'rejected' | 'failed';
}

export interface DevelopmentGate {
  readonly viteDevelopmentMode: boolean;
  readonly toolsFlag: string | undefined;
}

export function developmentToolsEnabled(gate: DevelopmentGate): boolean {
  return gate.viteDevelopmentMode && gate.toolsFlag === 'enabled';
}

export function requireAdministrator(session: AdminSession | null): AdminSession {
  if (session === null || session.administrator.role !== 'administrator') {
    throw new Error('An authenticated administrator session is required.');
  }
  return session;
}

export function requireAuditReason(reason: string): string {
  const normalized = reason.trim();
  if (normalized.length === 0) {
    throw new Error('An audit reason is required.');
  }
  if (normalized.length > 1_000) {
    throw new Error('Audit reasons must be 1,000 characters or fewer.');
  }
  return normalized;
}

export function requireSimulationRound(
  session: AdminSession | null,
  developmentEnabled: boolean,
  round: AdminRound,
): AdminSession {
  const administrator = requireAdministrator(session);
  if (!developmentEnabled) {
    throw new Error(
      'Simulation tools are unavailable outside the explicit development environment.',
    );
  }
  if (round.environment !== 'development') {
    throw new Error('Simulated participants cannot be added to a non-development round.');
  }
  return administrator;
}

const coordinatePair = /(?:[-+]?\d{1,2}(?:\.\d{3,})\s*[,/]\s*[-+]?\d{1,3}(?:\.\d{3,}))/gu;
const labeledCoordinate = /\b(?:lat(?:itude)?|lon(?:gitude)?)[\s:=]+[-+]?\d{1,3}(?:\.\d+)?\b/giu;

export function redactSensitiveText(value: string): string {
  return value
    .replace(coordinatePair, '[location redacted]')
    .replace(labeledCoordinate, '[location redacted]');
}

export function formatTimestamp(value: string | null): string {
  if (value === null) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return 'Invalid timestamp';
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed);
}

export function humanizeIdentifier(value: string): string {
  return value.replaceAll('_', ' ');
}
