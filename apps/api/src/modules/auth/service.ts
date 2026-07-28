import { randomUUID } from 'node:crypto';

import { RETENTION } from '@zombio/contracts';

import { ApiModuleError } from './errors';
import type { PasswordHasher } from './password';
import { AuthorizationPolicy, type AccountAccessState } from './policies';
import {
  type AccessTokenClaims,
  type AccessTokenSigner,
  type Clock,
  type RefreshTokenCodec,
} from './tokens';

export interface AuthCredential extends AccountAccessState {
  readonly accountId: string;
  readonly passwordHash: string;
  readonly playerId: string;
}

export interface SessionPrincipal extends AccountAccessState {
  readonly accountId: string;
  readonly playerId: string;
  readonly sessionId: string;
}

export interface SessionIdentity {
  readonly accountId: string;
  readonly deviceId: string;
  readonly playerId: string;
  readonly sessionId: string;
}

export type RefreshRotationResult =
  | { readonly kind: 'rotated'; readonly session: SessionIdentity }
  | { readonly kind: 'expired' | 'invalid' | 'reused' };

export interface AuthStore {
  findCredentialByEmail(
    normalizedEmail: string,
    consent: ConsentRequirement,
  ): Promise<AuthCredential | null>;
  createSession(input: {
    readonly accountId: string;
    readonly deviceId: string;
    readonly expiresAt: Date;
    readonly issuedAt: Date;
    readonly refreshTokenHash: Uint8Array;
    readonly requestId: string;
  }): Promise<SessionIdentity>;
  rotateRefreshSession(input: {
    readonly consent: ConsentRequirement;
    readonly currentTokenHash: Uint8Array;
    readonly nextExpiresAt: Date;
    readonly nextTokenHash: Uint8Array;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<RefreshRotationResult>;
  getSessionPrincipal(input: {
    readonly accountId: string;
    readonly consent: ConsentRequirement;
    readonly now: Date;
    readonly sessionId: string;
  }): Promise<SessionPrincipal | null>;
  revokeSession(input: {
    readonly accountId: string;
    readonly now: Date;
    readonly requestId: string;
    readonly sessionId: string;
  }): Promise<void>;
  recordLoginRejected(input: {
    readonly accountId: string | null;
    readonly now: Date;
    readonly requestId: string;
  }): Promise<void>;
}

export interface ConsentRequirement {
  readonly privacyVersion: string;
  readonly termsVersion: string;
}

export interface CreateSessionInput {
  readonly deviceId: string;
  readonly email: string;
  readonly password: string;
}

export interface RefreshSessionInput {
  readonly refreshToken: string;
}

export interface TokenSet {
  readonly accessExpiresAt: string;
  readonly accessToken: string;
  readonly refreshExpiresAt: string;
  readonly refreshToken: string;
}

export interface AuthServiceOptions {
  readonly consent: ConsentRequirement;
  readonly refreshLifetimeMs?: number;
}

export class AuthService {
  private readonly accessTokens: AccessTokenSigner;
  private readonly clock: Clock;
  private readonly consent: ConsentRequirement;
  private readonly passwords: PasswordHasher;
  private readonly policy: AuthorizationPolicy;
  private readonly locationStops:
    { readonly deleteAccount: (accountId: string) => Promise<void> } | undefined;
  private readonly refreshLifetimeMs: number;
  private readonly refreshTokens: RefreshTokenCodec;
  private readonly store: AuthStore;

  constructor(
    dependencies: {
      readonly accessTokens: AccessTokenSigner;
      readonly clock: Clock;
      readonly passwords: PasswordHasher;
      readonly refreshTokens: RefreshTokenCodec;
      readonly store: AuthStore;
      readonly policy?: AuthorizationPolicy;
      readonly locationStops?: { readonly deleteAccount: (accountId: string) => Promise<void> };
    },
    options: AuthServiceOptions,
  ) {
    this.accessTokens = dependencies.accessTokens;
    this.clock = dependencies.clock;
    this.passwords = dependencies.passwords;
    this.refreshTokens = dependencies.refreshTokens;
    this.store = dependencies.store;
    this.locationStops = dependencies.locationStops;
    this.policy = dependencies.policy ?? new AuthorizationPolicy();
    this.consent = options.consent;
    this.refreshLifetimeMs = options.refreshLifetimeMs ?? RETENTION.refreshSessionMs;
  }

  async createSession(input: CreateSessionInput, requestId: string): Promise<TokenSet> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const credential = await this.store.findCredentialByEmail(normalizedEmail, this.consent);
    const passwordMatches =
      credential !== null && (await this.passwords.verify(credential.passwordHash, input.password));

    if (credential === null || !passwordMatches) {
      await this.store.recordLoginRejected({
        accountId: credential?.accountId ?? null,
        now: this.clock.now(),
        requestId,
      });
      throw new ApiModuleError('AUTH_INVALID_CREDENTIALS', 'Email or password is incorrect', 401);
    }

    this.policy.assertAdultGameAccess(credential);
    const now = this.clock.now();
    const refresh = this.refreshTokens.issue();
    const refreshExpiresAt = new Date(now.getTime() + this.refreshLifetimeMs);
    const session = await this.store.createSession({
      accountId: credential.accountId,
      deviceId: input.deviceId,
      expiresAt: refreshExpiresAt,
      issuedAt: now,
      refreshTokenHash: refresh.hash,
      requestId,
    });

    return this.issueTokenSet(session, refresh.token, refreshExpiresAt);
  }

  async refreshSession(input: RefreshSessionInput, requestId: string): Promise<TokenSet> {
    const now = this.clock.now();
    const nextRefresh = this.refreshTokens.issue();
    const nextExpiresAt = new Date(now.getTime() + this.refreshLifetimeMs);
    const rotation = await this.store.rotateRefreshSession({
      consent: this.consent,
      currentTokenHash: this.refreshTokens.hash(input.refreshToken),
      nextExpiresAt,
      nextTokenHash: nextRefresh.hash,
      now,
      requestId,
    });

    if (rotation.kind !== 'rotated') {
      const code = rotation.kind === 'expired' ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_INVALID_CREDENTIALS';
      throw new ApiModuleError(code, 'The refresh token is invalid or expired', 401);
    }

    return this.issueTokenSet(rotation.session, nextRefresh.token, nextExpiresAt);
  }

  async authenticateAccessToken(token: string): Promise<SessionPrincipal> {
    if (token.length === 0) {
      throw new ApiModuleError('AUTH_REQUIRED', 'An access token is required', 401);
    }
    const claims = await this.accessTokens.verify(token);
    const principal = await this.store.getSessionPrincipal({
      accountId: claims.accountId,
      consent: this.consent,
      now: this.clock.now(),
      sessionId: claims.sessionId,
    });

    if (principal === null || principal.playerId !== claims.playerId) {
      throw new ApiModuleError('AUTH_REQUIRED', 'The session is no longer active', 401);
    }
    this.policy.assertAccountAccess(principal);
    return principal;
  }

  async logout(principal: SessionPrincipal, requestId: string): Promise<void> {
    await this.store.revokeSession({
      accountId: principal.accountId,
      now: this.clock.now(),
      requestId,
      sessionId: principal.sessionId,
    });
    await this.locationStops?.deleteAccount(principal.accountId);
  }

  private async issueTokenSet(
    session: SessionIdentity,
    refreshToken: string,
    refreshExpiresAt: Date,
  ): Promise<TokenSet> {
    const claims: AccessTokenClaims = {
      accountId: session.accountId,
      playerId: session.playerId,
      sessionId: session.sessionId,
      tokenId: randomUUID(),
    };
    const access = await this.accessTokens.sign(claims);

    return {
      accessExpiresAt: access.expiresAt.toISOString(),
      accessToken: access.token,
      refreshExpiresAt: refreshExpiresAt.toISOString(),
      refreshToken,
    };
  }
}

export function createAuthService(
  dependencies: ConstructorParameters<typeof AuthService>[0],
  options: AuthServiceOptions,
): AuthService {
  return new AuthService(dependencies, options);
}
