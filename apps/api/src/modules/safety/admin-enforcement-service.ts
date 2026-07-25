import type { ProximitySafetyRepositoryPort, SafetyClock } from './ports';
import { SafetyRequestError } from './incident-report-service';

export interface AuthenticatedAdmin {
  readonly accountId: string;
  readonly role: 'admin';
}

export interface AdminEnforcementReceipt {
  readonly enforcementId: string;
  readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
  readonly createdAt: string;
}

export class AdminEnforcementService {
  constructor(
    private readonly repository: ProximitySafetyRepositoryPort,
    private readonly clock: SafetyClock,
  ) {}

  async enforce(input: {
    readonly principal: AuthenticatedAdmin | null;
    readonly playerId: string;
    readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
    readonly reason: string;
    readonly requestId: string;
  }): Promise<AdminEnforcementReceipt> {
    if (input.principal === null || input.principal.role !== 'admin') {
      throw new SafetyRequestError('AUTH_REQUIRED');
    }
    const reason = input.reason.trim();
    if (reason.length < 1 || reason.length > 1_000) {
      throw new SafetyRequestError('VALIDATION_FAILED');
    }
    const enforcement = await this.repository.applyAdminEnforcement({
      adminAccountId: input.principal.accountId,
      playerId: input.playerId,
      action: input.action,
      reason,
      requestId: input.requestId,
      occurredAt: this.clock.now(),
    });
    return {
      enforcementId: enforcement.enforcementId,
      action: enforcement.action,
      createdAt: enforcement.createdAt.toISOString(),
    };
  }
}
