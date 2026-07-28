import { randomUUID } from 'node:crypto';

import { ApiModuleError } from '../auth/errors';
import type { Clock } from '../auth/tokens';
import type { AdministratorAccess } from '../admin/access';
import type { AuthenticatedSessionPrincipal } from '../admin/types';
import type { ElevationTokenIssuer, PasskeyStore, WebAuthnProvider } from './types';

const CHALLENGE_LIFETIME_MS = 5 * 60_000;

export interface PasskeyServiceOptions {
  readonly expectedOrigin: string;
  readonly rpId: string;
  readonly rpName: string;
}

export class PasskeyService {
  constructor(
    private readonly dependencies: {
      readonly access: AdministratorAccess;
      readonly clock: Clock;
      readonly elevationTokens: ElevationTokenIssuer;
      readonly store: PasskeyStore;
      readonly webauthn: WebAuthnProvider;
    },
    private readonly options: PasskeyServiceOptions,
  ) {}

  async beginRegistration(
    principal: AuthenticatedSessionPrincipal,
    input: { readonly bootstrapSecret?: string | undefined },
    elevated: boolean,
  ) {
    const administrator = await this.dependencies.access.authorize(
      principal,
      'passkeys.registration.begin',
    );
    const passkeyCount = await this.dependencies.store.countActivePasskeys(principal.accountId);
    if (passkeyCount === 0) {
      if (
        input.bootstrapSecret === undefined ||
        !(await this.dependencies.store.consumeBootstrapSecret(
          input.bootstrapSecret,
          this.dependencies.clock.now(),
        ))
      ) {
        throw new ApiModuleError(
          'AUTH_REQUIRED',
          'A valid single-use bootstrap secret is required',
          403,
        );
      }
    } else if (!elevated) {
      throw new ApiModuleError('AUTH_REQUIRED', 'Passkey elevation is required', 403);
    }

    const now = this.dependencies.clock.now();
    const challengeId = randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_LIFETIME_MS);
    const credentials = await this.dependencies.store.listActivePasskeys(principal.accountId);
    const options = await this.dependencies.webauthn.registrationOptions({
      accountId: principal.accountId,
      challenge: challengeId,
      credentials,
      displayName: administrator.identity.displayName,
      rpId: this.options.rpId,
      rpName: this.options.rpName,
    });
    await this.dependencies.store.createChallenge({
      accountId: principal.accountId,
      challengeId,
      expiresAt,
      now,
      purpose: 'registration',
    });
    return { challengeId, expiresAt: expiresAt.toISOString(), options };
  }

  async verifyRegistration(
    principal: AuthenticatedSessionPrincipal,
    input: {
      readonly challengeId: string;
      readonly credential: Record<string, unknown>;
      readonly name: string;
    },
  ) {
    await this.dependencies.access.authorize(principal, 'passkeys.registration.verify');
    const now = this.dependencies.clock.now();
    const available = await this.dependencies.store.consumeChallenge({
      accountId: principal.accountId,
      challengeId: input.challengeId,
      now,
      purpose: 'registration',
    });
    if (!available) throw invalidPasskey();
    const result = await this.dependencies.webauthn.verifyRegistration({
      challenge: input.challengeId,
      credential: input.credential,
      expectedOrigin: this.options.expectedOrigin,
      rpId: this.options.rpId,
    });
    if (!result.verified) throw invalidPasskey();
    const passkey = await this.dependencies.store.createPasskey({
      accountId: principal.accountId,
      backedUp: result.backedUp,
      credentialId: result.credentialId,
      deviceType: result.deviceType,
      name: input.name,
      now,
      publicKey: result.publicKey,
      signatureCounter: result.signatureCounter,
      transports: result.transports,
    });
    return {
      createdAt: passkey.createdAt,
      id: passkey.id,
      lastUsedAt: passkey.lastUsedAt,
      name: passkey.name,
    };
  }

  async beginAuthentication(principal: AuthenticatedSessionPrincipal) {
    await this.dependencies.access.authorize(principal, 'passkeys.authentication.begin');
    const credentials = await this.dependencies.store.listActivePasskeys(principal.accountId);
    if (credentials.length === 0) {
      throw new ApiModuleError('AUTH_REQUIRED', 'No passkey is registered', 403);
    }
    const now = this.dependencies.clock.now();
    const challengeId = randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_LIFETIME_MS);
    const options = await this.dependencies.webauthn.authenticationOptions({
      challenge: challengeId,
      credentials,
      rpId: this.options.rpId,
    });
    await this.dependencies.store.createChallenge({
      accountId: principal.accountId,
      challengeId,
      expiresAt,
      now,
      purpose: 'authentication',
    });
    return { challengeId, expiresAt: expiresAt.toISOString(), options };
  }

  async verifyAuthentication(
    principal: AuthenticatedSessionPrincipal,
    input: {
      readonly challengeId: string;
      readonly credential: Record<string, unknown>;
    },
  ) {
    await this.dependencies.access.authorize(principal, 'passkeys.authentication.verify');
    const credentialId = credentialIdFromResponse(input.credential);
    const passkey = await this.dependencies.store.findActivePasskey(
      principal.accountId,
      credentialId,
    );
    if (passkey === null) throw invalidPasskey();
    const now = this.dependencies.clock.now();
    const available = await this.dependencies.store.consumeChallenge({
      accountId: principal.accountId,
      challengeId: input.challengeId,
      now,
      purpose: 'authentication',
    });
    if (!available) throw invalidPasskey();
    const result = await this.dependencies.webauthn.verifyAuthentication({
      challenge: input.challengeId,
      credential: input.credential,
      expectedOrigin: this.options.expectedOrigin,
      passkey,
      rpId: this.options.rpId,
    });
    if (!result.verified) throw invalidPasskey();
    const updated = await this.dependencies.store.markPasskeyUsed({
      id: passkey.id,
      now,
      signatureCounter: result.newCounter,
    });
    if (!updated && !(passkey.signatureCounter === 0 && result.newCounter === 0)) {
      throw invalidPasskey();
    }
    return this.dependencies.elevationTokens.issue(principal);
  }
}

export function createPasskeyService(
  dependencies: ConstructorParameters<typeof PasskeyService>[0],
  options: PasskeyServiceOptions,
): PasskeyService {
  return new PasskeyService(dependencies, options);
}

function credentialIdFromResponse(credential: Record<string, unknown>): Uint8Array {
  const id = credential.id;
  if (typeof id !== 'string' || id.length < 1) throw invalidPasskey();
  try {
    return Buffer.from(id, 'base64url');
  } catch {
    throw invalidPasskey();
  }
}

function invalidPasskey(): ApiModuleError {
  return new ApiModuleError('AUTH_REQUIRED', 'Passkey verification failed', 403);
}
