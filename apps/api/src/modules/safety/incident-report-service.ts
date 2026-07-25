import { randomUUID } from 'node:crypto';

import type {
  IncidentCategory,
  ProximitySafetyRepositoryPort,
  SafetyClock,
} from './ports';

export interface AuthenticatedPlayer {
  readonly accountId: string;
  readonly playerId: string;
}

export interface IncidentReportReceipt {
  readonly reportId: string;
  readonly receivedAt: string;
}

export class SafetyRequestError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'AUTH_REQUIRED') {
    super(code === 'AUTH_REQUIRED' ? 'Authentication required' : 'Safety request is invalid');
    this.name = 'SafetyRequestError';
  }
}

export class IncidentReportService {
  constructor(
    private readonly repository: ProximitySafetyRepositoryPort,
    private readonly clock: SafetyClock,
  ) {}

  async report(input: {
    readonly principal: AuthenticatedPlayer | null;
    readonly reportedPlayerId: string;
    readonly roundId: string | null;
    readonly category: IncidentCategory;
    readonly description: string;
    readonly idempotencyKey: string;
  }): Promise<IncidentReportReceipt> {
    const principal = input.principal;
    if (principal === null) {
      throw new SafetyRequestError('AUTH_REQUIRED');
    }
    const description = input.description.trim();
    if (
      principal.playerId === input.reportedPlayerId ||
      description.length < 1 ||
      description.length > 2_000 ||
      input.idempotencyKey.length < 16 ||
      input.idempotencyKey.length > 128
    ) {
      throw new SafetyRequestError('VALIDATION_FAILED');
    }

    const record = await this.repository.createIncidentReport({
      reporterAccountId: principal.accountId,
      reporterPlayerId: principal.playerId,
      reportedPlayerId: input.reportedPlayerId,
      roundId: input.roundId,
      category: input.category,
      description,
      idempotencyKey: input.idempotencyKey,
      receivedAt: this.clock.now(),
    });
    return { reportId: record.reportId, receivedAt: record.receivedAt.toISOString() };
  }

  static requestId(): string {
    return randomUUID();
  }
}
