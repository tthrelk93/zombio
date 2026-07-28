import { randomUUID } from 'node:crypto';

import { jwtVerify, SignJWT } from 'jose';

import { ApiModuleError } from '../auth/errors';
import type { Clock } from '../auth/tokens';
import type { AuthenticatedSessionPrincipal } from '../admin/types';
import type { ElevationTokenIssuer, ElevationTokenVerifier } from './types';

const ELEVATION_LIFETIME_MS = 15 * 60_000;

export class AdminElevationTokens implements ElevationTokenIssuer, ElevationTokenVerifier {
  constructor(
    private readonly key: Uint8Array,
    private readonly clock: Clock,
    private readonly options: {
      readonly audience?: string;
      readonly issuer?: string;
    } = {},
  ) {
    if (key.byteLength < 32) {
      throw new RangeError('Admin elevation signing keys must contain at least 32 bytes');
    }
  }

  async issue(principal: AuthenticatedSessionPrincipal) {
    const issuedAt = this.clock.now();
    const expiresAt = new Date(issuedAt.getTime() + ELEVATION_LIFETIME_MS);
    const token = await new SignJWT({ amr: ['pwd', 'webauthn'], sid: principal.sessionId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience(this.options.audience ?? 'zombio-admin')
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .setIssuedAt(Math.floor(issuedAt.getTime() / 1000))
      .setIssuer(this.options.issuer ?? 'zombio-api')
      .setJti(randomUUID())
      .setSubject(principal.accountId)
      .sign(this.key);
    return {
      amr: ['pwd', 'webauthn'] as ['pwd', 'webauthn'],
      expiresAt: expiresAt.toISOString(),
      issuedAt: issuedAt.toISOString(),
      token,
    };
  }

  async verify(token: string, principal: AuthenticatedSessionPrincipal): Promise<void> {
    try {
      const verified = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        audience: this.options.audience ?? 'zombio-admin',
        currentDate: this.clock.now(),
        issuer: this.options.issuer ?? 'zombio-api',
      });
      const amr = verified.payload.amr;
      if (
        verified.payload.sub !== principal.accountId ||
        verified.payload.sid !== principal.sessionId ||
        !Array.isArray(amr) ||
        amr.length !== 2 ||
        amr[0] !== 'pwd' ||
        amr[1] !== 'webauthn'
      ) {
        throw new TypeError('Elevation token claims do not match the password session');
      }
    } catch (error) {
      throw new ApiModuleError('AUTH_REQUIRED', 'A current passkey elevation is required', 403, {
        cause: error,
      });
    }
  }
}
