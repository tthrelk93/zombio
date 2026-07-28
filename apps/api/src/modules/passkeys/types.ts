import type { AuthenticatedSessionPrincipal } from '../admin/types';

export interface StoredAdminPasskey {
  readonly accountId: string;
  readonly backedUp: boolean;
  readonly createdAt: string;
  readonly credentialId: Uint8Array;
  readonly deviceType: string;
  readonly id: string;
  readonly lastUsedAt: string | null;
  readonly name: string;
  readonly publicKey: Uint8Array;
  readonly signatureCounter: number;
  readonly transports: readonly string[];
}

export interface PasskeyStore {
  consumeBootstrapSecret(secret: string, now: Date): Promise<boolean>;
  consumeChallenge(input: {
    readonly accountId: string;
    readonly challengeId: string;
    readonly now: Date;
    readonly purpose: 'authentication' | 'registration';
  }): Promise<boolean>;
  countActivePasskeys(accountId: string): Promise<number>;
  createChallenge(input: {
    readonly accountId: string;
    readonly challengeId: string;
    readonly expiresAt: Date;
    readonly now: Date;
    readonly purpose: 'authentication' | 'registration';
  }): Promise<void>;
  createPasskey(input: {
    readonly accountId: string;
    readonly backedUp: boolean;
    readonly credentialId: Uint8Array;
    readonly deviceType: string;
    readonly name: string;
    readonly now: Date;
    readonly publicKey: Uint8Array;
    readonly signatureCounter: number;
    readonly transports: readonly string[];
  }): Promise<StoredAdminPasskey>;
  findActivePasskey(
    accountId: string,
    credentialId: Uint8Array,
  ): Promise<StoredAdminPasskey | null>;
  listActivePasskeys(accountId: string): Promise<readonly StoredAdminPasskey[]>;
  markPasskeyUsed(input: {
    readonly id: string;
    readonly now: Date;
    readonly signatureCounter: number;
  }): Promise<boolean>;
}

export interface WebAuthnRegistrationResult {
  readonly backedUp: boolean;
  readonly credentialId: Uint8Array;
  readonly deviceType: string;
  readonly publicKey: Uint8Array;
  readonly signatureCounter: number;
  readonly transports: readonly string[];
  readonly verified: boolean;
}

export interface WebAuthnAuthenticationResult {
  readonly newCounter: number;
  readonly verified: boolean;
}

export interface WebAuthnProvider {
  authenticationOptions(input: {
    readonly challenge: string;
    readonly credentials: readonly StoredAdminPasskey[];
    readonly rpId: string;
  }): Promise<Record<string, unknown>>;
  registrationOptions(input: {
    readonly accountId: string;
    readonly challenge: string;
    readonly credentials: readonly StoredAdminPasskey[];
    readonly displayName: string;
    readonly rpId: string;
    readonly rpName: string;
  }): Promise<Record<string, unknown>>;
  verifyAuthentication(input: {
    readonly challenge: string;
    readonly credential: Record<string, unknown>;
    readonly expectedOrigin: string;
    readonly passkey: StoredAdminPasskey;
    readonly rpId: string;
  }): Promise<WebAuthnAuthenticationResult>;
  verifyRegistration(input: {
    readonly challenge: string;
    readonly credential: Record<string, unknown>;
    readonly expectedOrigin: string;
    readonly rpId: string;
  }): Promise<WebAuthnRegistrationResult>;
}

export interface ElevationTokenIssuer {
  issue(principal: AuthenticatedSessionPrincipal): Promise<{
    readonly amr: ['pwd', 'webauthn'];
    readonly expiresAt: string;
    readonly issuedAt: string;
    readonly token: string;
  }>;
}

export interface ElevationTokenVerifier {
  verify(token: string, principal: AuthenticatedSessionPrincipal): Promise<void>;
}
