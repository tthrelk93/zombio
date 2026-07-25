import { describe, expect, it } from 'vitest';
import {
  CONTRACT_INVARIANTS,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  GAME_RULES,
  PORTS,
  PushPayloadSchema,
  ServerWebSocketMessageSchema,
} from '../src/index.js';

describe('sealed contract invariants', () => {
  it('uses explicit units for game rules and ports', () => {
    expect(GAME_RULES.proximityDistanceMeters).toBe(9.144);
    expect(GAME_RULES.infectionReversalWindowMs).toBe(60_000);
    expect(PORTS.apiTls).toBe(8443);
    expect(CONTRACT_INVARIANTS.coordinatesAreNeverDurable).toBe(true);
  });

  it('maps every stable error code to an HTTP status', () => {
    expect(Object.keys(ERROR_HTTP_STATUS).sort()).toEqual(
      [...ERROR_CODES].sort(),
    );
  });

  it('rejects undeclared fields in published payloads', () => {
    expect(
      PushPayloadSchema.safeParse({
        notificationId: '00000000-0000-4000-8000-000000000001',
        occurredAt: '2026-01-01T00:00:00.000Z',
        roundId: '00000000-0000-4000-8000-000000000002',
        type: 'nearby-zombie',
        unexpectedField: true,
      }).success,
    ).toBe(false);

    expect(
      ServerWebSocketMessageSchema.safeParse({
        messageId: '00000000-0000-4000-8000-000000000003',
        sentAt: '2026-01-01T00:00:00.000Z',
        type: 'connection.pong',
        payload: { unexpectedField: true },
      }).success,
    ).toBe(false);
  });
});
