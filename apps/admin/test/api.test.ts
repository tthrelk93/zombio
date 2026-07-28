import { describe, expect, it, vi } from 'vitest';

import { AdminApiClient } from '../src/api';
import { type AdminRound, type AdminSession } from '../src/domain';

const session: AdminSession = {
  accessToken: 'a'.repeat(32),
  accessExpiresAt: '2026-07-26T00:00:00.000Z',
  administrator: {
    id: '00000001-0000-4000-8000-000000000001',
    email: 'admin@example.test',
    displayName: 'Test administrator',
    role: 'administrator',
  },
};

const developmentRound: AdminRound = {
  id: '00000001-0000-4000-8000-000000000002',
  name: 'Development round',
  status: 'active',
  environment: 'development',
  startsAt: '2026-07-25T00:00:00.000Z',
  endedAt: null,
  participantCount: 0,
  survivorCount: 0,
  zombieCount: 0,
  simulatedParticipantCount: 0,
  eventRevision: 0,
};

function createClient(fetcher = vi.fn<typeof fetch>()) {
  return new AdminApiClient({
    baseUrl: 'https://api.example.test',
    developmentGate: { viteDevelopmentMode: true, toolsFlag: 'enabled' },
    fetcher,
  });
}

describe('AdminApiClient enforcement guards', () => {
  it('binds the default fetch implementation to the browser receiver', async () => {
    const browserFetch = vi.fn(function (this: typeof globalThis) {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      return Promise.resolve(
        new Response(JSON.stringify({ rounds: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', browserFetch);
    try {
      const client = new AdminApiClient({
        baseUrl: 'https://api.example.test',
        developmentGate: { viteDevelopmentMode: true, toolsFlag: 'enabled' },
      });

      await client.listRounds(session);

      expect(browserFetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not send a suspension without an audit reason', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const client = createClient(fetcher);

    await expect(
      client.suspendPlayer(session, '00000001-0000-4000-8000-000000000003', '  '),
    ).rejects.toThrow('audit reason is required');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not send simulated movement for a production round', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const client = createClient(fetcher);

    await expect(
      client.moveSimulatedParticipant(
        session,
        { ...developmentRound, environment: 'production' },
        '00000001-0000-4000-8000-000000000004',
        { direction: 'north', stepMeters: 9, auditReason: 'Scenario movement' },
      ),
    ).rejects.toThrow('non-development round');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requests only the redacted event representation', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ events: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const client = createClient(fetcher);

    await client.listRedactedEvents(session, developmentRound.id);

    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      `https://api.example.test/api/v1/admin/rounds/${developmentRound.id}/events?view=redacted&limit=100`,
    );
  });
});
