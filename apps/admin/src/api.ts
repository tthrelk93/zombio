import { z } from 'zod';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import {
  AdminElevationTokenSchema,
  AdminPasskeyAuthenticationOptionsSchema,
  AdminPasskeyRegistrationOptionsSchema,
  AdminPasskeySchema,
  GeneralInviteCreatedSchema,
  GeneralInvitePageSchema,
  GeneralInviteSchema,
  RoundReadinessSchema,
} from '@zombio/contracts';

import {
  developmentToolsEnabled,
  redactSensitiveText,
  requireAdministrator,
  requireAuditReason,
  requireSimulationRound,
  type AdminRound,
  type AdminSession,
  type AuditEvent,
  type GeneralInvite,
  type GeneralInviteCreated,
  type DevelopmentGate,
  type Incident,
  type RedactedRoundEvent,
  type RoundReadiness,
  type SimulatedParticipant,
  type SimulationState,
} from './domain';

const TimestampSchema = z.string().datetime({ offset: true });
const NullableTimestampSchema = TimestampSchema.nullable();
const UuidSchema = z.string().uuid();

const TokenSetSchema = z.object({
  accessToken: z.string().min(24),
  accessExpiresAt: TimestampSchema,
  refreshToken: z.string().min(24),
  refreshExpiresAt: TimestampSchema,
});

const AdminIdentitySchema = z.object({
  id: UuidSchema,
  email: z.string().email(),
  displayName: z.string().min(1).max(100),
  role: z.literal('administrator'),
});

const AdminRoundSchema = z.object({
  id: UuidSchema,
  name: z.string().min(1).max(100),
  status: z.enum(['scheduled', 'active', 'completed', 'canceled']),
  environment: z.enum(['development', 'production']),
  startsAt: TimestampSchema,
  endedAt: NullableTimestampSchema,
  participantCount: z.number().int().nonnegative(),
  survivorCount: z.number().int().nonnegative(),
  zombieCount: z.number().int().nonnegative(),
  simulatedParticipantCount: z.number().int().nonnegative().default(0),
  eventRevision: z.number().int().nonnegative(),
});

const AdminRoundPageSchema = z.object({ rounds: z.array(AdminRoundSchema) });

const SimulatedParticipantSchema = z.object({
  id: UuidSchema,
  displayName: z.string().min(1).max(40),
  state: z.enum([
    'survivor',
    'infection_pending',
    'zombie_incubating',
    'zombie_active',
    'forfeited',
  ]),
  zone: z.string().min(1).max(100),
  lastMovedAt: NullableTimestampSchema,
  simulated: z.literal(true),
});

const SimulationStateSchema = z.object({
  roundId: UuidSchema,
  now: TimestampSchema,
  seed: z.number().int().nonnegative(),
  participants: z.array(SimulatedParticipantSchema),
});

const IncidentSchema = z.object({
  id: UuidSchema,
  reporterPlayerId: UuidSchema,
  reporterLabel: z.string().min(1).max(100),
  reportedPlayerId: UuidSchema,
  reportedLabel: z.string().min(1).max(100),
  roundId: UuidSchema.nullable(),
  category: z.enum(['harassment', 'unsafe_behavior', 'cheating', 'inappropriate_name', 'other']),
  description: z.string().min(1).max(2_000),
  status: z.enum(['open', 'reviewing', 'resolved', 'dismissed']),
  createdAt: TimestampSchema,
  resolvedAt: NullableTimestampSchema,
});

const IncidentPageSchema = z.object({ reports: z.array(IncidentSchema) });

const RedactedEventSchema = z
  .object({
    id: UuidSchema,
    occurredAt: TimestampSchema,
    revision: z.number().int().nonnegative(),
    category: z.string().min(1).max(100),
    summary: z.string().min(1).max(500),
    actorLabel: z.string().min(1).max(100).nullable(),
    subjectLabel: z.string().min(1).max(100).nullable(),
    locationDetail: z.literal('redacted'),
  })
  .strict();

const RedactedEventPageSchema = z.object({ events: z.array(RedactedEventSchema) }).strict();

const AuditEventSchema = z.object({
  id: UuidSchema,
  occurredAt: TimestampSchema,
  actorType: z.enum(['account', 'admin', 'service']),
  action: z.string().min(1).max(100),
  subjectType: z.string().min(1).max(100),
  outcome: z.enum(['accepted', 'rejected', 'failed']),
});

const AuditPageSchema = z.object({ events: z.array(AuditEventSchema) });

interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'DELETE';
  readonly accessToken?: string;
  readonly elevationToken?: string | undefined;
  readonly body?: unknown;
}

export interface ApiClientOptions {
  readonly baseUrl: string;
  readonly developmentGate: DevelopmentGate;
  readonly fetcher?: typeof fetch;
}

export interface AddSimulatedParticipantInput {
  readonly displayName: string;
  readonly initialState: 'survivor' | 'zombie_active';
  readonly zone: string;
}

export interface MoveSimulatedParticipantInput {
  readonly direction: 'north' | 'south' | 'east' | 'west' | 'stay';
  readonly stepMeters: number;
  readonly auditReason: string;
}

export class AdminApiClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;
  private readonly developmentEnabled: boolean;

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/u, '');
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.developmentEnabled = developmentToolsEnabled(options.developmentGate);
  }

  isDevelopmentEnabled(): boolean {
    return this.developmentEnabled;
  }

  async authenticate(email: string, password: string): Promise<AdminSession> {
    const tokenSet = TokenSetSchema.parse(
      await this.request('/api/v1/sessions', {
        method: 'POST',
        body: { email, password, deviceId: crypto.randomUUID() },
      }),
    );
    const administrator = AdminIdentitySchema.parse(
      await this.request('/api/v1/admin/session', { accessToken: tokenSet.accessToken }),
    );
    return {
      accessToken: tokenSet.accessToken,
      accessExpiresAt: tokenSet.accessExpiresAt,
      administrator,
    };
  }

  async registerInitialPasskey(
    session: AdminSession,
    name: string,
    bootstrapSecret: string,
  ): Promise<void> {
    const administrator = requireAdministrator(session);
    const challenge = AdminPasskeyRegistrationOptionsSchema.parse(
      await this.request('/api/v1/admin/passkeys/registration-options', {
        method: 'POST',
        accessToken: administrator.accessToken,
        body: { bootstrapSecret },
      }),
    );
    const credential = await startRegistration({ optionsJSON: challenge.options as never });
    AdminPasskeySchema.parse(
      await this.request('/api/v1/admin/passkeys', {
        method: 'POST',
        accessToken: administrator.accessToken,
        body: { challengeId: challenge.challengeId, credential, name },
      }),
    );
  }

  async elevate(session: AdminSession): Promise<AdminSession> {
    const administrator = requireAdministrator(session);
    const challenge = AdminPasskeyAuthenticationOptionsSchema.parse(
      await this.request('/api/v1/admin/elevation-options', {
        method: 'POST',
        accessToken: administrator.accessToken,
      }),
    );
    const credential = await startAuthentication({ optionsJSON: challenge.options as never });
    const elevation = AdminElevationTokenSchema.parse(
      await this.request('/api/v1/admin/elevations', {
        method: 'POST',
        accessToken: administrator.accessToken,
        body: { challengeId: challenge.challengeId, credential },
      }),
    );
    return { ...session, elevation };
  }

  async signOut(session: AdminSession): Promise<void> {
    requireAdministrator(session);
    await this.request('/api/v1/sessions/current', {
      method: 'DELETE',
      accessToken: session.accessToken,
    });
  }

  async listRounds(session: AdminSession): Promise<readonly AdminRound[]> {
    const administrator = requireAdministrator(session);
    const payload = await this.request('/api/v1/admin/rounds?limit=100', {
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
    });
    return AdminRoundPageSchema.parse(payload).rounds;
  }

  async createRound(
    session: AdminSession,
    input: { readonly name: string; readonly safetyEndsAt: string; readonly startsAt: string },
  ): Promise<{ readonly roundId: string }> {
    const administrator = requireAdministrator(session);
    return (await this.request('/api/v1/admin/rounds', {
      method: 'POST',
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
      body: input,
    })) as { readonly roundId: string };
  }

  async cancelRound(session: AdminSession, roundId: string, auditReason: string): Promise<void> {
    const administrator = requireAdministrator(session);
    await this.request(`/api/v1/admin/rounds/${roundId}/cancellation`, {
      method: 'POST',
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
      body: { reason: requireAuditReason(auditReason) },
    });
  }

  async getRoundReadiness(session: AdminSession, roundId: string): Promise<RoundReadiness> {
    const administrator = requireAdministrator(session);
    return RoundReadinessSchema.parse(
      await this.request(`/api/v1/admin/rounds/${roundId}/readiness`, {
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
      }),
    );
  }

  async createGeneralInvite(
    session: AdminSession,
    roundId: string,
    input: {
      readonly expiresAt: string;
      readonly idempotencyKey: string;
      readonly maximumUses: number;
    },
  ): Promise<GeneralInviteCreated> {
    const administrator = requireAdministrator(session);
    return GeneralInviteCreatedSchema.parse(
      await this.request(`/api/v1/admin/rounds/${roundId}/general-invites`, {
        method: 'POST',
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
        body: input,
      }),
    );
  }

  async listGeneralInvites(
    session: AdminSession,
    roundId: string,
  ): Promise<readonly GeneralInvite[]> {
    const administrator = requireAdministrator(session);
    return GeneralInvitePageSchema.parse(
      await this.request(`/api/v1/admin/rounds/${roundId}/general-invites`, {
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
      }),
    ).invites;
  }

  async revokeGeneralInvite(
    session: AdminSession,
    roundId: string,
    inviteId: string,
    auditReason: string,
  ): Promise<GeneralInvite> {
    const administrator = requireAdministrator(session);
    return GeneralInviteSchema.parse(
      await this.request(`/api/v1/admin/rounds/${roundId}/general-invites/${inviteId}/revocation`, {
        method: 'POST',
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
        body: { reason: requireAuditReason(auditReason) },
      }),
    );
  }

  async getSimulation(session: AdminSession, round: AdminRound): Promise<SimulationState> {
    const administrator = requireSimulationRound(session, this.developmentEnabled, round);
    const payload = await this.request(`/api/v1/admin/development/rounds/${round.id}/simulation`, {
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
    });
    return SimulationStateSchema.parse(payload);
  }

  async setSeed(session: AdminSession, round: AdminRound, seed: number): Promise<SimulationState> {
    const administrator = requireSimulationRound(session, this.developmentEnabled, round);
    if (!Number.isSafeInteger(seed) || seed < 0) {
      throw new Error('The deterministic seed must be a non-negative safe integer.');
    }
    const payload = await this.request(
      `/api/v1/admin/development/rounds/${round.id}/simulation/seed`,
      {
        method: 'POST',
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
        body: { seed },
      },
    );
    return SimulationStateSchema.parse(payload);
  }

  async advanceClock(
    session: AdminSession,
    round: AdminRound,
    milliseconds: number,
  ): Promise<SimulationState> {
    const administrator = requireSimulationRound(session, this.developmentEnabled, round);
    if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0) {
      throw new Error('Clock advancement must be a positive whole number of milliseconds.');
    }
    const payload = await this.request(
      `/api/v1/admin/development/rounds/${round.id}/simulation/clock-advancements`,
      {
        method: 'POST',
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
        body: { milliseconds },
      },
    );
    return SimulationStateSchema.parse(payload);
  }

  async addSimulatedParticipant(
    session: AdminSession,
    round: AdminRound,
    input: AddSimulatedParticipantInput,
  ): Promise<SimulatedParticipant> {
    const administrator = requireSimulationRound(session, this.developmentEnabled, round);
    const payload = await this.request(
      `/api/v1/admin/development/rounds/${round.id}/simulated-participants`,
      {
        method: 'POST',
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
        body: input,
      },
    );
    return SimulatedParticipantSchema.parse(payload);
  }

  async moveSimulatedParticipant(
    session: AdminSession,
    round: AdminRound,
    participantId: string,
    input: MoveSimulatedParticipantInput,
  ): Promise<SimulatedParticipant> {
    const administrator = requireSimulationRound(session, this.developmentEnabled, round);
    if (
      !Number.isSafeInteger(input.stepMeters) ||
      input.stepMeters < 0 ||
      input.stepMeters > 1_000
    ) {
      throw new Error('Simulated movement must be between 0 and 1,000 whole meters.');
    }
    const payload = await this.request(
      `/api/v1/admin/development/rounds/${round.id}/simulated-participants/${participantId}/movements`,
      {
        method: 'POST',
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
        body: {
          direction: input.direction,
          stepMeters: input.stepMeters,
          reason: requireAuditReason(input.auditReason),
        },
      },
    );
    return SimulatedParticipantSchema.parse(payload);
  }

  async listIncidents(session: AdminSession): Promise<readonly Incident[]> {
    const administrator = requireAdministrator(session);
    const payload = await this.request('/api/v1/admin/abuse-reports?limit=100', {
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
    });
    return IncidentPageSchema.parse(payload).reports.map((incident) => ({
      ...incident,
      description: redactSensitiveText(incident.description),
    }));
  }

  async suspendPlayer(session: AdminSession, playerId: string, auditReason: string): Promise<void> {
    const administrator = requireAdministrator(session);
    await this.request(`/api/v1/admin/players/${playerId}/moderation-actions`, {
      method: 'POST',
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
      body: { action: 'suspend', reason: requireAuditReason(auditReason) },
    });
  }

  async dismissIncident(
    session: AdminSession,
    playerId: string,
    reportId: string,
    auditReason: string,
  ): Promise<void> {
    const administrator = requireAdministrator(session);
    await this.request(`/api/v1/admin/players/${playerId}/moderation-actions`, {
      method: 'POST',
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
      body: {
        action: 'dismiss_report',
        reportId,
        reason: requireAuditReason(auditReason),
      },
    });
  }

  async forfeitPlayer(
    session: AdminSession,
    roundId: string,
    playerId: string,
    auditReason: string,
  ): Promise<void> {
    const administrator = requireAdministrator(session);
    await this.request(`/api/v1/admin/rounds/${roundId}/players/${playerId}/forfeitures`, {
      method: 'POST',
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
      body: { reason: requireAuditReason(auditReason) },
    });
  }

  async listRedactedEvents(
    session: AdminSession,
    roundId: string,
  ): Promise<readonly RedactedRoundEvent[]> {
    const administrator = requireAdministrator(session);
    const payload = await this.request(
      `/api/v1/admin/rounds/${roundId}/events?view=redacted&limit=100`,
      {
        accessToken: administrator.accessToken,
        elevationToken: administrator.elevation?.token,
      },
    );
    return RedactedEventPageSchema.parse(payload).events.map((event) => ({
      ...event,
      summary: redactSensitiveText(event.summary),
    }));
  }

  async listAuditEvents(session: AdminSession): Promise<readonly AuditEvent[]> {
    const administrator = requireAdministrator(session);
    const payload = await this.request('/api/v1/admin/audit-events?limit=100', {
      accessToken: administrator.accessToken,
      elevationToken: administrator.elevation?.token,
    });
    return AuditPageSchema.parse(payload).events;
  }

  private async request(path: string, options: RequestOptions = {}): Promise<unknown> {
    const headers = new Headers({ Accept: 'application/json' });
    if (options.accessToken !== undefined) {
      headers.set('Authorization', `Bearer ${options.accessToken}`);
    }
    if (options.elevationToken !== undefined) {
      headers.set('X-Admin-Elevation', options.elevationToken);
    }
    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      credentials: 'same-origin',
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    if (!response.ok) {
      throw new Error(await responseError(response));
    }
    if (response.status === 204) {
      return null;
    }
    return response.json() as Promise<unknown>;
  }
}

async function responseError(response: Response): Promise<string> {
  const fallback = `Request failed with status ${response.status}.`;
  try {
    const body: unknown = await response.json();
    const parsed = z.object({ message: z.string().min(1).max(500) }).safeParse(body);
    return parsed.success ? parsed.data.message : fallback;
  } catch {
    return fallback;
  }
}
