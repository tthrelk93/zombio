import type {
  ProximitySafetyRepositoryPort,
  SafetyClock,
  SafetyForfeitSignalSink,
} from './ports';
import type { AuthenticatedPlayer } from './incident-report-service';
import { SafetyRequestError } from './incident-report-service';

export interface SafetyBlockReceipt {
  readonly accepted: true;
  readonly effectiveAt: string;
}

export class SafetyBlockService {
  constructor(
    private readonly repository: ProximitySafetyRepositoryPort,
    private readonly forfeits: SafetyForfeitSignalSink,
    private readonly clock: SafetyClock,
  ) {}

  async block(input: {
    readonly principal: AuthenticatedPlayer | null;
    readonly blockedPlayerId: string;
    readonly requestId: string;
  }): Promise<SafetyBlockReceipt> {
    const principal = input.principal;
    if (principal === null) {
      throw new SafetyRequestError('AUTH_REQUIRED');
    }
    if (principal.playerId === input.blockedPlayerId) {
      throw new SafetyRequestError('VALIDATION_FAILED');
    }
    const effectiveAt = this.clock.now();
    const record = await this.repository.createSafetyBlock({
      reporterPlayerId: principal.playerId,
      blockedPlayerId: input.blockedPlayerId,
      requestId: input.requestId,
      effectiveAt,
    });
    if (record.created) {
      await this.forfeits.emit({
        participantPlayerId: principal.playerId,
        reason: 'safety_block',
        occurredAt: record.effectiveAt,
      });
    }
    return { accepted: true, effectiveAt: record.effectiveAt.toISOString() };
  }

  async mayCoEnroll(firstPlayerId: string, secondPlayerId: string): Promise<boolean> {
    if (firstPlayerId === secondPlayerId) {
      return true;
    }
    return !(await this.repository.hasCoEnrollmentExclusion(firstPlayerId, secondPlayerId));
  }
}
