import { describe, expect, it } from 'vitest';

import {
  ADMIN_ROUTES,
  AdultEligibilityReceiptSchema,
  API_BASE_PATH,
  CreateAccountRequestSchema,
  ERROR_CODES,
  GAME_RULES,
  LOCATION_PRIVACY_BOUNDARY,
  JoinRoundRequestSchema,
  PreRegistrationEligibilityProofRequestSchema,
  PreRegistrationEligibilityProofResponseSchema,
  PushPayloadSchema,
  REST_ROUTES,
  RETENTION,
  SERVICE_PORTS,
  UNITS,
  WithdrawConsentRequestSchema,
  WEBSOCKET_PATH,
} from '../src';

describe('frozen platform constants', () => {
  it('states rule values in explicit SI and millisecond units', () => {
    expect(UNITS).toEqual({
      distance: 'meters',
      duration: 'milliseconds',
      speed: 'meters_per_second',
      timestamp: 'rfc3339_utc',
    });
    expect(GAME_RULES.infectionRadiusMeters).toBe(9.144);
    expect(GAME_RULES.reversalWindowMs).toBe(60_000);
    expect(GAME_RULES.immunityDurationMs).toBe(1_800_000);
    expect(GAME_RULES.incubationDurationMs).toBe(3_600_000);
    expect(GAME_RULES.maximumAcceptedHorizontalAccuracyMeters).toBe(9.144);
  });

  it('freezes the protocol paths and service ports', () => {
    expect(API_BASE_PATH).toBe('/api/v1');
    expect(WEBSOCKET_PATH).toBe('/api/v1/ws');
    expect(SERVICE_PORTS).toMatchObject({ api: 3000, publicHttps: 8443, postgres: 5432 });
  });

  it('makes transient and durable retention boundaries explicit', () => {
    expect(RETENTION.rawLocationRedisTtlMs).toBe(120_000);
    expect(RETENTION.securityAuditMs).toBe(30 * 24 * 60 * 60_000);
    expect(RETENTION.securityAuditContent).toBe('redacted_metadata_only');
    expect(LOCATION_PRIVACY_BOUNDARY.durableStore).toBe('none');
  });
});

describe('versioned public surface', () => {
  it('uses stable versioned paths for all non-health REST routes', () => {
    for (const [name, route] of Object.entries(REST_ROUTES)) {
      if (name !== 'health') {
        expect(route.path.startsWith(API_BASE_PATH)).toBe(true);
      }
    }
    for (const route of Object.values(ADMIN_ROUTES)) {
      expect(route.path.startsWith(`${API_BASE_PATH}/admin`)).toBe(true);
    }
  });

  it('keeps stable errors unique', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });

  it('accepts a privacy-safe push payload', () => {
    const parsed = PushPayloadSchema.parse({
      version: 1,
      notificationId: '00000001-0000-4000-8000-000000000001',
      roundId: '00000001-0000-4000-8000-000000000002',
      type: 'infection.started',
      infectionAttemptId: '00000001-0000-4000-8000-000000000003',
      reversalDeadline: '2026-01-01T00:01:00.000Z',
    });
    expect(parsed.type).toBe('infection.started');
  });

  it('types adult eligibility and consent withdrawal mutations', () => {
    expect(
      AdultEligibilityReceiptSchema.parse({
        status: 'eligible',
        policyVersion: '2026-01',
        recordedAt: '2026-01-01T00:00:00.000Z',
      }).status,
    ).toBe('eligible');
    expect(
      WithdrawConsentRequestSchema.parse({
        consent: 'location_processing',
        idempotencyKey: 'validation-key-0001',
      }).consent,
    ).toBe('location_processing');
  });

  it('keeps date of birth confined to the preregistration eligibility request', () => {
    expect(
      PreRegistrationEligibilityProofRequestSchema.parse({ dateOfBirth: '2000-01-01' }),
    ).toEqual({ dateOfBirth: '2000-01-01' });

    const proof = PreRegistrationEligibilityProofResponseSchema.parse({
      adultEligibilityToken: 'adult-eligibility-token-0001',
      expiresAt: '2026-01-01T00:10:00.000Z',
      dateOfBirth: '2000-01-01',
    });
    expect(proof).not.toHaveProperty('dateOfBirth');

    const account = CreateAccountRequestSchema.parse({
      email: 'player@example.com',
      password: 'correct horse battery staple',
      displayName: 'Player One',
      consent: {
        termsVersion: '2026-01',
        privacyVersion: '2026-01',
        locationProcessingAcceptedAt: '2026-01-01T00:00:00.000Z',
      },
      adultEligibilityToken: 'adult-eligibility-token-0001',
      dateOfBirth: '2000-01-01',
    });
    expect(account).not.toHaveProperty('dateOfBirth');
  });

  it('requires identity proof fields when creating accounts and joining rounds', () => {
    expect(
      CreateAccountRequestSchema.safeParse({
        email: 'player@example.com',
        password: 'correct horse battery staple',
        displayName: 'Player One',
        consent: {
          termsVersion: '2026-01',
          privacyVersion: '2026-01',
          locationProcessingAcceptedAt: '2026-01-01T00:00:00.000Z',
        },
      }).success,
    ).toBe(false);
    expect(
      JoinRoundRequestSchema.safeParse({ idempotencyKey: 'validation-key-0001' }).success,
    ).toBe(false);
  });
});
