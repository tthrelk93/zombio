export interface StoredAuditEvent {
  readonly id: string;
  readonly occurredAt: Date;
  readonly actorType: 'account' | 'admin' | 'service';
  readonly action: string;
  readonly subjectType: string;
  readonly requestId: string | null;
  readonly outcome: 'accepted' | 'rejected' | 'failed';
}

/** Admin-safe view. Actor and subject identifiers and arbitrary context never cross this boundary. */
export interface RedactedAuditEvent {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorType: 'account' | 'admin' | 'service';
  readonly actorId: null;
  readonly action: string;
  readonly subjectType: string;
  readonly subjectId: null;
  readonly requestId: string | null;
  readonly outcome: 'accepted' | 'rejected' | 'failed';
}

export function redactAuditEvent(event: StoredAuditEvent): RedactedAuditEvent {
  return {
    id: event.id,
    occurredAt: event.occurredAt.toISOString(),
    actorType: event.actorType,
    actorId: null,
    action: event.action,
    subjectType: event.subjectType,
    subjectId: null,
    requestId: event.requestId,
    outcome: event.outcome,
  };
}
