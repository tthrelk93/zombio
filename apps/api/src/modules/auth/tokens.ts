import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { jwtVerify, SignJWT } from 'jose';

import { ApiModuleError } from './errors';

export interface Clock {
  now(): Date;
}

export interface AccessTokenClaims {
  readonly accountId: string;
  readonly playerId: string;
  readonly sessionId: string;
  readonly tokenId: string;
}

export interface SignedAccessToken {
  readonly expiresAt: Date;
  readonly token: string;
}

export interface AccessTokenSignerOptions {
  readonly audience?: string;
  readonly issuer?: string;
  readonly lifetimeMs?: number;
}

export class AccessTokenSigner {
  private readonly audience: string;
  private readonly clock: Clock;
  private readonly issuer: string;
  private readonly key: Uint8Array;
  private readonly lifetimeMs: number;

  constructor(key: Uint8Array, clock: Clock, options: AccessTokenSignerOptions = {}) {
    if (key.byteLength < 32) {
      throw new RangeError('Access-token signing keys must contain at least 32 bytes');
    }

    this.key = key.slice();
    this.clock = clock;
    this.issuer = options.issuer ?? 'zombio-api';
    this.audience = options.audience ?? 'zombio-mobile';
    this.lifetimeMs = options.lifetimeMs ?? 15 * 60_000;
  }

  async sign(claims: AccessTokenClaims): Promise<SignedAccessToken> {
    const issuedAt = this.clock.now();
    const expiresAt = new Date(issuedAt.getTime() + this.lifetimeMs);
    const token = await new SignJWT({
      player_id: claims.playerId,
      sid: claims.sessionId,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience(this.audience)
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .setIssuedAt(Math.floor(issuedAt.getTime() / 1000))
      .setIssuer(this.issuer)
      .setJti(claims.tokenId)
      .setSubject(claims.accountId)
      .sign(this.key);

    return { expiresAt, token };
  }

  async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const result = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        audience: this.audience,
        currentDate: this.clock.now(),
        issuer: this.issuer,
      });
      const { jti, player_id: playerId, sid: sessionId, sub: accountId } = result.payload;

      if (
        typeof accountId !== 'string' ||
        typeof playerId !== 'string' ||
        typeof sessionId !== 'string' ||
        typeof jti !== 'string'
      ) {
        throw new TypeError('Access token is missing required claims');
      }

      return { accountId, playerId, sessionId, tokenId: jti };
    } catch (error) {
      throw new ApiModuleError(
        'AUTH_TOKEN_EXPIRED',
        'The access token is invalid or expired',
        401,
        {
          cause: error,
        },
      );
    }
  }
}

export interface RefreshTokenMaterial {
  readonly hash: Uint8Array;
  readonly token: string;
}

export class RefreshTokenCodec {
  issue(): RefreshTokenMaterial {
    const token = randomBytes(32).toString('base64url');
    return { hash: this.hash(token), token };
  }

  hash(token: string): Uint8Array {
    return createHash('sha256').update(token, 'utf8').digest();
  }

  hashesEqual(left: Uint8Array, right: Uint8Array): boolean {
    return left.byteLength === right.byteLength && timingSafeEqual(left, right);
  }
}
