import { randomUUID } from 'node:crypto';

import { jwtVerify, SignJWT } from 'jose';

import { ApiModuleError } from '../auth/errors';
import type { Clock } from '../auth/tokens';

export interface AdultEligibilityProofInput {
  readonly attestedAt?: string;
  readonly dateOfBirth: string;
  readonly isAdult?: boolean;
  readonly policyVersion?: string;
}

export const ADULT_ELIGIBILITY_PROOF_MAX_LIFETIME_MS = 10 * 60_000;

export interface EligibilityDecision {
  readonly attestedAt: Date;
  readonly eligible: boolean;
  readonly policyVersion: string;
}

export interface IssuedAdultEligibilityProof {
  readonly expiresAt: Date;
  readonly receipt: {
    readonly policyVersion: string;
    readonly recordedAt: string;
    readonly status: 'eligible';
  };
  readonly token: string;
}

export interface AdultEligibilityVerifier {
  issue?(input: AdultEligibilityProofInput): Promise<IssuedAdultEligibilityProof>;
  verify(evidence: unknown, evaluatedAt: Date): Promise<EligibilityDecision>;
}

export interface EligibilityProofReplayGuard {
  consume(tokenId: string, expiresAt: Date, now: Date): Promise<boolean>;
}

export class InMemoryEligibilityProofReplayGuard implements EligibilityProofReplayGuard {
  private readonly consumed = new Map<string, number>();

  async consume(tokenId: string, expiresAt: Date, now: Date): Promise<boolean> {
    for (const [id, expiresAtMs] of this.consumed) {
      if (expiresAtMs <= now.getTime()) this.consumed.delete(id);
    }
    if (this.consumed.has(tokenId)) return false;
    this.consumed.set(tokenId, expiresAt.getTime());
    return true;
  }
}

export interface AdultEligibilityProofServiceOptions {
  readonly attestationMaxAgeMs?: number;
  readonly audience?: string;
  readonly issuer?: string;
  readonly lifetimeMs?: number;
  readonly policyVersion: string;
}

export class AdultEligibilityProofService implements AdultEligibilityVerifier {
  private readonly attestationMaxAgeMs: number;
  private readonly audience: string;
  private readonly clock: Clock;
  private readonly issuer: string;
  private readonly key: Uint8Array;
  private readonly lifetimeMs: number;
  private readonly policyVersion: string;
  private readonly replayGuard: EligibilityProofReplayGuard;

  constructor(
    key: Uint8Array,
    clock: Clock,
    options: AdultEligibilityProofServiceOptions,
    replayGuard: EligibilityProofReplayGuard = new InMemoryEligibilityProofReplayGuard(),
  ) {
    if (key.byteLength < 32) {
      throw new RangeError('Adult-eligibility signing keys must contain at least 32 bytes');
    }
    if (options.policyVersion.length === 0 || options.policyVersion.length > 32) {
      throw new RangeError('Adult-eligibility policy versions must contain 1 to 32 characters');
    }

    this.key = key.slice();
    this.clock = clock;
    this.replayGuard = replayGuard;
    this.policyVersion = options.policyVersion;
    this.issuer = options.issuer ?? 'zombio-api';
    this.audience = options.audience ?? 'zombio-account-registration';
    this.lifetimeMs = options.lifetimeMs ?? 5 * 60_000;
    this.attestationMaxAgeMs = options.attestationMaxAgeMs ?? 5 * 60_000;

    if (
      !Number.isSafeInteger(this.lifetimeMs) ||
      this.lifetimeMs <= 0 ||
      this.lifetimeMs > ADULT_ELIGIBILITY_PROOF_MAX_LIFETIME_MS
    ) {
      throw new RangeError(
        'Adult-eligibility proof lifetime must be a positive integer no greater than ten minutes',
      );
    }
    if (!Number.isSafeInteger(this.attestationMaxAgeMs) || this.attestationMaxAgeMs < 0) {
      throw new RangeError('Adult-eligibility attestation age must be a non-negative integer');
    }
  }

  async issue(input: AdultEligibilityProofInput): Promise<IssuedAdultEligibilityProof> {
    const now = this.clock.now();
    const attestedAt = input.attestedAt === undefined ? now : parseInstant(input.attestedAt);
    const dateOfBirth = parseDateOfBirth(input.dateOfBirth);
    if (
      (input.policyVersion !== undefined && input.policyVersion !== this.policyVersion) ||
      input.isAdult === false ||
      attestedAt === null ||
      dateOfBirth === null ||
      attestedAt.getTime() > now.getTime() ||
      now.getTime() - attestedAt.getTime() > this.attestationMaxAgeMs ||
      !isAtLeast18(dateOfBirth, now)
    ) {
      throw eligibilityRequired();
    }

    const expiresAt = new Date(now.getTime() + this.lifetimeMs);
    const token = await new SignJWT({
      adult: true,
      attested_at: attestedAt.toISOString(),
      policy_version: this.policyVersion,
      purpose: 'account_registration',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience(this.audience)
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .setIssuedAt(Math.floor(now.getTime() / 1000))
      .setIssuer(this.issuer)
      .setJti(randomUUID())
      .sign(this.key);

    return {
      expiresAt,
      receipt: {
        policyVersion: this.policyVersion,
        recordedAt: now.toISOString(),
        status: 'eligible',
      },
      token,
    };
  }

  async verify(evidence: unknown, evaluatedAt: Date): Promise<EligibilityDecision> {
    if (typeof evidence !== 'string' || evidence.length < 16 || evidence.length > 4096) {
      throw eligibilityRequired();
    }

    try {
      const result = await jwtVerify(evidence, this.key, {
        algorithms: ['HS256'],
        audience: this.audience,
        currentDate: evaluatedAt,
        issuer: this.issuer,
      });
      const {
        adult,
        attested_at: attestedAtValue,
        exp,
        iat,
        jti,
        policy_version: policyVersion,
        purpose,
      } = result.payload;
      const attestedAt = typeof attestedAtValue === 'string' ? parseInstant(attestedAtValue) : null;
      if (
        adult !== true ||
        typeof exp !== 'number' ||
        !Number.isSafeInteger(exp) ||
        typeof iat !== 'number' ||
        !Number.isSafeInteger(iat) ||
        typeof jti !== 'string' ||
        jti.length === 0 ||
        policyVersion !== this.policyVersion ||
        purpose !== 'account_registration' ||
        attestedAt === null ||
        attestedAt.getTime() > evaluatedAt.getTime() ||
        iat * 1000 > evaluatedAt.getTime() ||
        iat * 1000 - attestedAt.getTime() > this.attestationMaxAgeMs ||
        exp <= iat ||
        (exp - iat) * 1000 > ADULT_ELIGIBILITY_PROOF_MAX_LIFETIME_MS
      ) {
        throw eligibilityRequired();
      }

      const expiresAt = new Date(exp * 1000);
      if (!(await this.replayGuard.consume(jti, expiresAt, evaluatedAt))) {
        throw eligibilityRequired();
      }
      return { attestedAt, eligible: true, policyVersion: this.policyVersion };
    } catch (error) {
      if (error instanceof ApiModuleError) throw error;
      throw eligibilityRequired(error);
    }
  }
}

function parseInstant(value: string): Date | null {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function parseDateOfBirth(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed;
}

function isAtLeast18(dateOfBirth: Date, evaluatedAt: Date): boolean {
  const eighteenthBirthday = new Date(
    Date.UTC(
      dateOfBirth.getUTCFullYear() + 18,
      dateOfBirth.getUTCMonth(),
      dateOfBirth.getUTCDate(),
    ),
  );
  return eighteenthBirthday.getTime() <= evaluatedAt.getTime();
}

function eligibilityRequired(cause?: unknown): ApiModuleError {
  return new ApiModuleError(
    'ADULT_ELIGIBILITY_REQUIRED',
    'Valid, unused proof of age 18 or older is required',
    403,
    cause === undefined ? {} : { cause },
  );
}
