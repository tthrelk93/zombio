import {
  AbuseReportReceiptSchema,
  AccountSchema,
  AdultEligibilityReceiptSchema,
  ApiErrorSchema,
  ConsentWithdrawalReceiptSchema,
  CreateSafetyBlockRequestSchema,
  CreateSessionRequestSchema,
  DeleteAccountReceiptSchema,
  DeleteAccountRequestSchema,
  DeviceRegistrationSchema,
  InfectionAttemptSchema,
  ForfeitRoundRequestSchema,
  JoinRoundRequestSchema,
  LocationSampleRequestSchema,
  LocationSampleReceiptSchema,
  NearbyTargetsSchema,
  LocationConsentReceiptSchema,
  OfficePilotCreateAccountRequestSchema,
  OfficePilotDeviceRegistrationRequestSchema,
  PublicRuntimeConfigurationSchema,
  ParticipantSchema,
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
  RefreshSessionRequestSchema,
  ReportPlayerRequestSchema,
  REST_ROUTES,
  ReverseInfectionRequestSchema,
  RoundForfeitReceiptSchema,
  RoundListSchema,
  RoundStateSchema,
  SafetyBlockReceiptSchema,
  SetAdultEligibilityRequestSchema,
  SetLocationConsentRequestSchema,
  StartInfectionRequestSchema,
  TokenSetSchema,
  WithdrawConsentRequestSchema,
} from '@zombio/contracts';

import { type SessionStore, type TokenSet } from './auth/session-store';
import { resolveApiUrl } from './config';
import { PlayerClientError, toPlayerClientError } from './errors';

export interface JsonApiTransport {
  post(path: string, body: unknown): Promise<unknown>;
}

export async function requestAdultEligibilityProof(
  transport: JsonApiTransport,
  dateOfBirth: string,
) {
  const body = PreRegistrationEligibilityProofRequestSchema.parse({ dateOfBirth });
  const response = await transport.post(
    REST_ROUTES.createPreRegistrationEligibilityProof.path,
    body,
  );
  return PreRegistrationEligibilityProofResponseSchema.parse(response);
}

interface Schema<T> {
  parse(value: unknown): T;
}

interface RequestOptions {
  authenticated?: boolean;
  body?: unknown;
  method?: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';
  retryAuthentication?: boolean;
}

export type Account = ReturnType<(typeof AccountSchema)['parse']>;
export type AdultEligibilityProof = ReturnType<
  (typeof PreRegistrationEligibilityProofResponseSchema)['parse']
>;
export type RoundList = ReturnType<(typeof RoundListSchema)['parse']>;
export type RoundState = ReturnType<(typeof RoundStateSchema)['parse']>;
export type Participant = ReturnType<(typeof ParticipantSchema)['parse']>;
export type InfectionAttempt = ReturnType<(typeof InfectionAttemptSchema)['parse']>;
export type LocationSample = ReturnType<(typeof LocationSampleRequestSchema)['parse']>;
export type RuntimeConfiguration = ReturnType<(typeof PublicRuntimeConfigurationSchema)['parse']>;

export class ApiClient {
  private refreshPromise: Promise<TokenSet> | null = null;

  constructor(
    private readonly sessions: SessionStore,
    private readonly baseUrl?: string,
  ) {}

  private async request<T>(
    path: string,
    schema: Schema<T>,
    options: RequestOptions = {},
  ): Promise<T> {
    const authenticated = options.authenticated ?? true;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (authenticated) {
      if (!(await this.sessions.hasFreshAccessToken())) {
        await this.refreshSession();
      }
      const accessToken = await this.sessions.accessToken();
      if (!accessToken) {
        throw new PlayerClientError('Sign in to continue.', { code: 'AUTH_REQUIRED' });
      }
      headers.Authorization = `Bearer ${accessToken}`;
    }

    let response: Response;
    try {
      response = await fetch(resolveApiUrl(path, this.baseUrl), {
        method: options.method ?? 'GET',
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    } catch (error) {
      throw toPlayerClientError(error);
    }

    const text = await response.text();
    let payload: unknown = null;
    if (text.length > 0) {
      try {
        payload = JSON.parse(text);
      } catch {
        throw new PlayerClientError('The server returned an unreadable response.', {
          code: 'INVALID_RESPONSE',
          retryable: true,
        });
      }
    }

    if (!response.ok) {
      const apiError = ApiErrorSchema.safeParse(payload);
      const expired =
        response.status === 401 ||
        (apiError.success && apiError.data.error.code === 'AUTH_TOKEN_EXPIRED');
      if (authenticated && expired && options.retryAuthentication !== false) {
        await this.refreshSession(true);
        return this.request(path, schema, { ...options, retryAuthentication: false });
      }
      throw toPlayerClientError(payload, response.status);
    }

    try {
      return schema.parse(payload);
    } catch {
      throw new PlayerClientError('The server returned an unreadable response.', {
        code: 'INVALID_RESPONSE',
        retryable: true,
      });
    }
  }

  createAdultEligibilityProof(dateOfBirth: string): Promise<AdultEligibilityProof> {
    return this.request(
      REST_ROUTES.createPreRegistrationEligibilityProof.path,
      PreRegistrationEligibilityProofResponseSchema,
      {
        authenticated: false,
        body: PreRegistrationEligibilityProofRequestSchema.parse({ dateOfBirth }),
        method: 'POST',
      },
    );
  }

  getRuntimeConfiguration(): Promise<RuntimeConfiguration> {
    return this.request(REST_ROUTES.runtimeConfiguration.path, PublicRuntimeConfigurationSchema, {
      authenticated: false,
    });
  }

  async createAccount(input: unknown): Promise<Account> {
    return this.request(REST_ROUTES.createAccount.path, AccountSchema, {
      authenticated: false,
      body: OfficePilotCreateAccountRequestSchema.parse(input),
      method: 'POST',
    });
  }

  async createSession(input: unknown): Promise<TokenSet> {
    const tokens = await this.request('/api/v1/sessions', TokenSetSchema, {
      authenticated: false,
      body: CreateSessionRequestSchema.parse(input),
      method: 'POST',
    });
    await this.sessions.writeTokens(tokens);
    return tokens;
  }

  async refreshSession(force = false): Promise<TokenSet> {
    if (!force && (await this.sessions.hasFreshAccessToken())) {
      const tokens = await this.sessions.readTokens();
      if (tokens) {
        return tokens;
      }
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      const current = await this.sessions.readTokens();
      if (!current) {
        throw new PlayerClientError('Sign in to continue.', { code: 'AUTH_REQUIRED' });
      }
      try {
        const tokens = await this.request('/api/v1/sessions/refresh', TokenSetSchema, {
          authenticated: false,
          body: RefreshSessionRequestSchema.parse({ refreshToken: current.refreshToken }),
          method: 'POST',
        });
        await this.sessions.writeTokens(tokens);
        return tokens;
      } catch (error) {
        await this.sessions.clear();
        throw error;
      }
    })();

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  getMe(): Promise<Account> {
    return this.request('/api/v1/me', AccountSchema);
  }

  setAdultEligibility(
    input: unknown,
  ): Promise<ReturnType<(typeof AdultEligibilityReceiptSchema)['parse']>> {
    return this.request('/api/v1/me/adult-eligibility', AdultEligibilityReceiptSchema, {
      body: SetAdultEligibilityRequestSchema.parse(input),
      method: 'PUT',
    });
  }

  withdrawConsent(
    input: unknown,
  ): Promise<ReturnType<(typeof ConsentWithdrawalReceiptSchema)['parse']>> {
    return this.request('/api/v1/me/consent-withdrawals', ConsentWithdrawalReceiptSchema, {
      body: WithdrawConsentRequestSchema.parse(input),
      method: 'POST',
    });
  }

  setLocationConsent(
    input: unknown,
  ): Promise<ReturnType<(typeof LocationConsentReceiptSchema)['parse']>> {
    return this.request(REST_ROUTES.setLocationConsent.path, LocationConsentReceiptSchema, {
      body: SetLocationConsentRequestSchema.parse(input),
      method: 'PUT',
    });
  }

  listRounds(): Promise<RoundList> {
    return this.request('/api/v1/rounds?limit=100', RoundListSchema);
  }

  getRound(roundId: string): Promise<RoundState> {
    return this.request(`/api/v1/rounds/${encodeURIComponent(roundId)}`, RoundStateSchema);
  }

  joinRound(roundId: string, input: unknown): Promise<Participant> {
    return this.request(
      `/api/v1/rounds/${encodeURIComponent(roundId)}/participants`,
      ParticipantSchema,
      {
        body: JoinRoundRequestSchema.parse(input),
        method: 'POST',
      },
    );
  }

  forfeitRound(
    roundId: string,
    input: unknown,
  ): Promise<ReturnType<(typeof RoundForfeitReceiptSchema)['parse']>> {
    return this.request(
      `/api/v1/rounds/${encodeURIComponent(roundId)}/forfeits`,
      RoundForfeitReceiptSchema,
      {
        body: ForfeitRoundRequestSchema.parse(input),
        method: 'POST',
      },
    );
  }

  listNearbyTargets(roundId: string): Promise<ReturnType<(typeof NearbyTargetsSchema)['parse']>> {
    return this.request(
      `/api/v1/rounds/${encodeURIComponent(roundId)}/nearby-targets`,
      NearbyTargetsSchema,
    );
  }

  startInfection(roundId: string, input: unknown): Promise<InfectionAttempt> {
    return this.request(
      `/api/v1/rounds/${encodeURIComponent(roundId)}/infection-attempts`,
      InfectionAttemptSchema,
      { body: StartInfectionRequestSchema.parse(input), method: 'POST' },
    );
  }

  reverseInfection(attemptId: string, input: unknown): Promise<InfectionAttempt> {
    return this.request(
      `/api/v1/infection-attempts/${encodeURIComponent(attemptId)}/reversal`,
      InfectionAttemptSchema,
      { body: ReverseInfectionRequestSchema.parse(input), method: 'POST' },
    );
  }

  async uploadLocationBatch(
    roundId: string,
    samples: readonly LocationSample[],
  ): Promise<readonly ReturnType<(typeof LocationSampleReceiptSchema)['parse']>[]> {
    const ordered = samples
      .map((sample) => LocationSampleRequestSchema.parse(sample))
      .sort((left, right) => left.sequence - right.sequence);
    const receipts = [];
    for (const sample of ordered) {
      receipts.push(
        await this.request(
          `/api/v1/rounds/${encodeURIComponent(roundId)}/location-samples`,
          LocationSampleReceiptSchema,
          { body: sample, method: 'POST' },
        ),
      );
    }
    return receipts;
  }

  registerDevice(input: unknown): Promise<ReturnType<(typeof DeviceRegistrationSchema)['parse']>> {
    const body = OfficePilotDeviceRegistrationRequestSchema.parse(input);
    return this.request(
      `/api/v1/devices/${encodeURIComponent(body.deviceId)}`,
      DeviceRegistrationSchema,
      {
        body,
        method: 'PUT',
      },
    );
  }

  reportPlayer(input: unknown): Promise<ReturnType<(typeof AbuseReportReceiptSchema)['parse']>> {
    return this.request('/api/v1/abuse-reports', AbuseReportReceiptSchema, {
      body: ReportPlayerRequestSchema.parse(input),
      method: 'POST',
    });
  }

  createSafetyBlock(
    input: unknown,
  ): Promise<ReturnType<(typeof SafetyBlockReceiptSchema)['parse']>> {
    return this.request('/api/v1/safety/blocks', SafetyBlockReceiptSchema, {
      body: CreateSafetyBlockRequestSchema.parse(input),
      method: 'POST',
    });
  }

  deleteAccount(): Promise<ReturnType<(typeof DeleteAccountReceiptSchema)['parse']>> {
    return this.request('/api/v1/me/deletion-requests', DeleteAccountReceiptSchema, {
      body: DeleteAccountRequestSchema.parse({ confirmation: 'DELETE' }),
      method: 'POST',
    });
  }

  async deleteSession(): Promise<void> {
    await this.request('/api/v1/sessions/current', { parse: () => null }, { method: 'DELETE' });
  }
}
