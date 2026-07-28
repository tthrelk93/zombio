import { afterEach, describe, expect, it, vi } from 'vitest';

import { requestPublicDeletion, tokenFromFragment, verifyPublicDeletion } from '../src/api';

afterEach(() => vi.unstubAllGlobals());

describe('public deletion client', () => {
  it('reads verification material from the fragment', () => {
    expect(tokenFromFragment('#token=opaque-token-123')).toBe('opaque-token-123');
    expect(tokenFromFragment('#unrelated=value')).toBeNull();
  });

  it('uses a generic request and submits verification in the body', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ accepted: true }), {
          headers: { 'content-type': 'application/json' },
          status: 202,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ accepted: true, requestedAt: '2026-07-28T20:00:00.000Z' }), {
          headers: { 'content-type': 'application/json' },
          status: 202,
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await requestPublicDeletion('player@example.com');
    await verifyPublicDeletion('opaque-token-123');

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      email: 'player@example.com',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      confirmation: 'DELETE',
      token: 'opaque-token-123',
    });
  });
});
