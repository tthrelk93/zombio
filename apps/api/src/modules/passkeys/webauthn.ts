import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';

import type { StoredAdminPasskey, WebAuthnProvider } from './types';

export class SimpleWebAuthnProvider implements WebAuthnProvider {
  async registrationOptions(input: {
    readonly accountId: string;
    readonly challenge: string;
    readonly credentials: readonly StoredAdminPasskey[];
    readonly displayName: string;
    readonly rpId: string;
    readonly rpName: string;
  }): Promise<Record<string, unknown>> {
    const options = await generateRegistrationOptions({
      attestationType: 'none',
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
      excludeCredentials: input.credentials.map((credential) => ({
        id: Buffer.from(credential.credentialId).toString('base64url'),
        transports: credential.transports as never,
      })),
      rpID: input.rpId,
      rpName: input.rpName,
      userDisplayName: input.displayName,
      userID: Buffer.from(input.accountId, 'utf8'),
      userName: input.displayName,
    });
    return { ...options, challenge: input.challenge };
  }

  async authenticationOptions(input: {
    readonly challenge: string;
    readonly credentials: readonly StoredAdminPasskey[];
    readonly rpId: string;
  }): Promise<Record<string, unknown>> {
    const options = await generateAuthenticationOptions({
      allowCredentials: input.credentials.map((credential) => ({
        id: Buffer.from(credential.credentialId).toString('base64url'),
        transports: credential.transports as never,
      })),
      rpID: input.rpId,
      userVerification: 'required',
    });
    return { ...options, challenge: input.challenge };
  }

  async verifyRegistration(input: {
    readonly challenge: string;
    readonly credential: Record<string, unknown>;
    readonly expectedOrigin: string;
    readonly rpId: string;
  }) {
    const result = await verifyRegistrationResponse({
      expectedChallenge: input.challenge,
      expectedOrigin: input.expectedOrigin,
      expectedRPID: input.rpId,
      requireUserVerification: true,
      response: input.credential as unknown as RegistrationResponseJSON,
    });
    const info = result.registrationInfo;
    if (!result.verified || info === undefined) {
      return {
        backedUp: false,
        credentialId: new Uint8Array(),
        deviceType: 'unknown',
        publicKey: new Uint8Array(),
        signatureCounter: 0,
        transports: [],
        verified: false,
      };
    }
    return {
      backedUp: info.credentialBackedUp,
      credentialId: Buffer.from(info.credential.id, 'base64url'),
      deviceType: info.credentialDeviceType,
      publicKey: info.credential.publicKey,
      signatureCounter: info.credential.counter,
      transports: info.credential.transports ?? [],
      verified: true,
    };
  }

  async verifyAuthentication(input: {
    readonly challenge: string;
    readonly credential: Record<string, unknown>;
    readonly expectedOrigin: string;
    readonly passkey: StoredAdminPasskey;
    readonly rpId: string;
  }) {
    const result = await verifyAuthenticationResponse({
      credential: {
        counter: input.passkey.signatureCounter,
        id: Buffer.from(input.passkey.credentialId).toString('base64url'),
        publicKey: new Uint8Array(input.passkey.publicKey),
        transports: input.passkey.transports as never,
      },
      expectedChallenge: input.challenge,
      expectedOrigin: input.expectedOrigin,
      expectedRPID: input.rpId,
      requireUserVerification: true,
      response: input.credential as unknown as AuthenticationResponseJSON,
    });
    return {
      newCounter: result.authenticationInfo.newCounter,
      verified: result.verified,
    };
  }
}
