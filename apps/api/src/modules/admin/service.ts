import { ApiModuleError } from '../auth/errors';
import type { Clock } from '../auth/tokens';
import type { AdministratorAccess } from './access';
import type {
  AdminRoundView,
  AdminStore,
  AuthenticatedSessionPrincipal,
  IncidentView,
  ModerationReceipt,
  RedactedAuditEventView,
  RedactedRoundEventView,
  RoundOperationsStore,
  RoundInviteView,
} from './types';

const coordinatePair = /(?:[-+]?\d{1,2}(?:\.\d{3,})\s*[,/]\s*[-+]?\d{1,3}(?:\.\d{3,}))/gu;
const labeledCoordinate = /\b(?:lat(?:itude)?|lon(?:gitude)?)[\s:=]+[-+]?\d{1,3}(?:\.\d+)?\b/giu;

export function redactSensitiveText(value: string): string {
  return value
    .replace(coordinatePair, '[location redacted]')
    .replace(labeledCoordinate, '[location redacted]');
}

function auditReason(value: string): string {
  const reason = redactSensitiveText(value.trim());
  if (reason.length < 1 || reason.length > 1_000) {
    throw new ApiModuleError(
      'VALIDATION_FAILED',
      'An audit reason of at most 1,000 characters is required',
      400,
    );
  }
  return reason;
}

function resourceNotFound(message: string): never {
  throw new ApiModuleError('RESOURCE_NOT_FOUND', message, 404);
}

export class AdminService {
  constructor(
    private readonly dependencies: {
      readonly access: AdministratorAccess;
      readonly clock: Clock;
      readonly store: AdminStore;
      readonly operations?: RoundOperationsStore;
      readonly generalInviteBaseUrl?: string;
      readonly locationStops?: {
        readonly deletePlayer: (playerId: string) => Promise<void>;
        readonly deleteRound: (roundId: string, playerId: string) => Promise<void>;
      };
    },
  ) {}

  async session(principal: AuthenticatedSessionPrincipal) {
    return (await this.dependencies.access.authorize(principal, 'session.read')).identity;
  }

  async listRounds(
    principal: AuthenticatedSessionPrincipal,
    input: { readonly cursor?: string; readonly limit: number; readonly status?: string },
  ): Promise<{
    readonly page: { readonly nextCursor: string | null };
    readonly rounds: readonly AdminRoundView[];
  }> {
    await this.dependencies.access.authorize(principal, 'rounds.list');
    if (this.dependencies.operations !== undefined) {
      const result = await this.dependencies.operations.listRounds(input);
      return {
        page: result.page,
        rounds: result.rounds.map((round) => ({
          ...round,
          environment: this.dependencies.store.environment,
          simulatedParticipantCount: 0,
        })),
      };
    }
    const rounds = await this.dependencies.store.listAdminRounds(input.limit);
    return {
      page: { nextCursor: null },
      rounds: rounds.map((round) => ({
        ...round,
        environment: this.dependencies.store.environment,
      })),
    };
  }

  async getRound(principal: AuthenticatedSessionPrincipal, roundId: string) {
    await this.dependencies.access.authorize(principal, 'rounds.read');
    const round = await this.requireOperations().getRound(roundId);
    return round ?? resourceNotFound('The round was not found');
  }

  async createRound(
    principal: AuthenticatedSessionPrincipal,
    input: { readonly name: string; readonly safetyEndsAt: string; readonly startsAt: string },
    requestId: string,
  ) {
    const administrator = await this.dependencies.access.authorize(principal, 'rounds.create');
    return this.requireOperations().createRound({
      administratorAccountId: administrator.accountId,
      name: input.name.trim(),
      now: this.dependencies.clock.now(),
      requestId,
      safetyEndsAt: new Date(input.safetyEndsAt),
      startsAt: new Date(input.startsAt),
    });
  }

  cancelRound(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    reason: string,
    requestId: string,
  ) {
    return this.cancelUsingAuthoritativePath(
      principal,
      roundId,
      reason,
      requestId,
      'rounds.cancel',
    );
  }

  emergencyStopRound(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    reason: string,
    requestId: string,
  ) {
    return this.cancelUsingAuthoritativePath(
      principal,
      roundId,
      reason,
      requestId,
      'rounds.emergency-stop',
    );
  }

  async getRoundReadiness(principal: AuthenticatedSessionPrincipal, roundId: string) {
    await this.dependencies.access.authorize(principal, 'rounds.readiness');
    const readiness = await this.requireOperations().getRoundReadiness(roundId);
    return readiness ?? resourceNotFound('The round was not found');
  }

  async createGeneralInvite(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    input: {
      readonly expiresAt: string;
      readonly idempotencyKey: string;
      readonly maximumUses: number;
    },
    requestId: string,
  ) {
    const administrator = await this.dependencies.access.authorize(
      principal,
      'general-invites.create',
    );
    const expiresAt = new Date(input.expiresAt);
    const now = this.dependencies.clock.now();
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw new ApiModuleError('VALIDATION_FAILED', 'Invite expiry must be in the future', 400);
    }
    const result = await this.requireOperations().createGeneralInvite({
      administratorAccountId: administrator.accountId,
      expiresAt,
      idempotencyKey: input.idempotencyKey,
      maximumUses: input.maximumUses,
      now,
      requestId,
      roundId,
    });
    if (result.kind === 'not-found') resourceNotFound('The round was not found');
    if (result.kind === 'not-scheduled') {
      throw new ApiModuleError('ROUND_NOT_JOINABLE', 'Invites require a scheduled round', 409);
    }
    if (result.kind === 'already-created') {
      throw new ApiModuleError(
        'IDEMPOTENCY_CONFLICT',
        'The invite code was already disclosed for this idempotency key',
        409,
      );
    }
    if (result.kind !== 'created') {
      throw new ApiModuleError('INTERNAL_ERROR', 'Invite creation returned an invalid result', 500);
    }
    const baseUrl = this.dependencies.generalInviteBaseUrl ?? 'https://zombio.invalid/join';
    return { ...result.invite, shareUrl: `${baseUrl}#${result.invite.code}` };
  }

  async listGeneralInvites(principal: AuthenticatedSessionPrincipal, roundId: string) {
    await this.dependencies.access.authorize(principal, 'general-invites.list');
    return { invites: await this.requireOperations().listGeneralInvites(roundId) };
  }

  async revokeGeneralInvite(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    inviteId: string,
    reason: string,
    requestId: string,
  ) {
    const administrator = await this.dependencies.access.authorize(
      principal,
      'general-invites.revoke',
    );
    const invite = await this.requireOperations().revokeGeneralInvite({
      administratorAccountId: administrator.accountId,
      inviteId,
      now: this.dependencies.clock.now(),
      reason: auditReason(reason),
      requestId,
      roundId,
    });
    return invite ?? resourceNotFound('The general invitation was not found');
  }

  async listPlayers(
    principal: AuthenticatedSessionPrincipal,
    input: { readonly cursor?: string; readonly limit: number; readonly status?: string },
  ) {
    await this.dependencies.access.authorize(principal, 'players.list');
    return this.requireOperations().listPlayers(input);
  }

  async listInvites(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
  ): Promise<readonly RoundInviteView[]> {
    await this.dependencies.access.authorize(principal, 'invites.list');
    return this.dependencies.store.listInvites(roundId);
  }

  async createInvite(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    input: { readonly expiresAt: string; readonly label: string; readonly maxUses: number | null },
    requestId: string,
  ): Promise<RoundInviteView> {
    const administrator = await this.dependencies.access.authorize(principal, 'invites.create');
    const label = input.label.trim();
    const expiresAt = new Date(input.expiresAt);
    const now = this.dependencies.clock.now();
    if (
      label.length < 1 ||
      label.length > 100 ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= now.getTime() ||
      (input.maxUses !== null && (!Number.isSafeInteger(input.maxUses) || input.maxUses < 1))
    ) {
      throw new ApiModuleError('VALIDATION_FAILED', 'The invite request is invalid', 400);
    }
    const invite = await this.dependencies.store.createInvite({
      administratorAccountId: administrator.accountId,
      expiresAt,
      label,
      maxUses: input.maxUses,
      now,
      requestId,
      roundId,
    });
    return invite ?? resourceNotFound('The round was not found');
  }

  async revokeInvite(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    inviteId: string,
    reason: string,
    requestId: string,
  ): Promise<RoundInviteView> {
    const administrator = await this.dependencies.access.authorize(principal, 'invites.revoke');
    const invite = await this.dependencies.store.revokeInvite({
      administratorAccountId: administrator.accountId,
      inviteId,
      now: this.dependencies.clock.now(),
      reason: auditReason(reason),
      requestId,
      roundId,
    });
    return invite ?? resourceNotFound('The round invite was not found');
  }

  async listIncidents(
    principal: AuthenticatedSessionPrincipal,
    limit: number,
  ): Promise<readonly IncidentView[]> {
    await this.dependencies.access.authorize(principal, 'incidents.list');
    return (await this.dependencies.store.listIncidents(limit)).map((incident) => ({
      ...incident,
      description: redactSensitiveText(incident.description),
    }));
  }

  async moderatePlayer(
    principal: AuthenticatedSessionPrincipal,
    playerId: string,
    input: {
      readonly action: 'suspend' | 'reinstate' | 'dismiss_report';
      readonly reason: string;
      readonly reportId?: string;
    },
    requestId: string,
  ): Promise<ModerationReceipt> {
    const administrator = await this.dependencies.access.authorize(principal, 'moderation.apply');
    if (input.action === 'dismiss_report' && input.reportId === undefined) {
      throw new ApiModuleError(
        'VALIDATION_FAILED',
        'A report ID is required to dismiss an incident',
        400,
      );
    }
    const receipt = await this.dependencies.store.applyModeration({
      action: input.action,
      administratorAccountId: administrator.accountId,
      now: this.dependencies.clock.now(),
      playerId,
      reason: auditReason(input.reason),
      reportId: input.reportId ?? null,
      requestId,
    });
    const moderation = receipt ?? resourceNotFound('The player or incident was not found');
    if (input.action === 'suspend') {
      await this.dependencies.locationStops?.deletePlayer(playerId);
    }
    return moderation;
  }

  async forfeitPlayer(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    playerId: string,
    reason: string,
    requestId: string,
  ): Promise<void> {
    const administrator = await this.dependencies.access.authorize(principal, 'moderation.forfeit');
    const result = await this.dependencies.store.forfeitPlayer({
      administratorAccountId: administrator.accountId,
      now: this.dependencies.clock.now(),
      playerId,
      reason: auditReason(reason),
      requestId,
      roundId,
    });
    if (result.kind === 'not-found') resourceNotFound('The round participant was not found');
    if (result.kind === 'conflict') {
      throw new ApiModuleError('CONFLICT', 'The participant could not be forfeited', 409);
    }
    await this.dependencies.locationStops?.deleteRound(roundId, playerId);
  }

  async listRedactedEvents(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    limit: number,
  ): Promise<readonly RedactedRoundEventView[]> {
    await this.dependencies.access.authorize(principal, 'events.list');
    return (await this.dependencies.store.listRedactedEvents(roundId, limit)).map((event) => ({
      ...event,
      summary: redactSensitiveText(event.summary),
    }));
  }

  async listAuditEvents(
    principal: AuthenticatedSessionPrincipal,
    limit: number,
  ): Promise<readonly RedactedAuditEventView[]> {
    await this.dependencies.access.authorize(principal, 'audits.list');
    return this.dependencies.store.listAuditEvents(limit);
  }

  private requireOperations(): RoundOperationsStore {
    if (this.dependencies.operations === undefined) {
      throw new ApiModuleError('INTERNAL_ERROR', 'Round operations are not configured', 500);
    }
    return this.dependencies.operations;
  }

  private async cancelUsingAuthoritativePath(
    principal: AuthenticatedSessionPrincipal,
    roundId: string,
    reason: string,
    requestId: string,
    action: string,
  ) {
    const administrator = await this.dependencies.access.authorize(principal, action);
    const receipt = await this.requireOperations().cancelRound({
      administratorAccountId: administrator.accountId,
      now: this.dependencies.clock.now(),
      reason: auditReason(reason),
      requestId,
      roundId,
    });
    if (receipt === null) resourceNotFound('The round was not found or is already completed');
    await Promise.all(
      receipt.playerIds.map((playerId) =>
        this.dependencies.locationStops?.deleteRound(receipt.roundId, playerId),
      ),
    );
    return {
      acceptedAt: receipt.acceptedAt,
      eventRevision: receipt.eventRevision,
      roundId: receipt.roundId,
      status: receipt.status,
    };
  }
}

export function createAdminService(
  dependencies: ConstructorParameters<typeof AdminService>[0],
): AdminService {
  return new AdminService(dependencies);
}
