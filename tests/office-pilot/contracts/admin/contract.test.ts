import { describe, expect, it } from 'vitest';

import { adminContractCanary } from './consumer';

describe('office-pilot admin contract', () => {
  it('requires elevated round and invitation operations', () => {
    expect(adminContractCanary.routes.createRound.authorization).toBe('admin-elevation');
    expect(adminContractCanary.routes.cancelRound.path).toBe(
      '/api/v1/admin/rounds/:roundId/cancellation',
    );
    expect(
      adminContractCanary.elevation.parse({
        amr: ['pwd', 'webauthn'],
        expiresAt: '2026-01-01T00:15:00.000Z',
        issuedAt: '2026-01-01T00:00:00.000Z',
        token: 'admin-elevation-token-0001',
      }).amr,
    ).toEqual(['pwd', 'webauthn']);
    expect(
      adminContractCanary.readiness.parse({
        eligible: 3,
        forfeited: 0,
        joined: 3,
        pushReady: 3,
        total: 3,
      }).joined,
    ).toBe(3);
  });
});
