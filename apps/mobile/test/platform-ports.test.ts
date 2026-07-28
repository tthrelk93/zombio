import { describe, expect, it, vi } from 'vitest';

import { SessionStore } from '../src/auth/session-store';
import type { SocketLike } from '../src/platform/ports';
import { createWebPlatformPorts } from '../src/platform/web-adapters';

describe('injected platform ports', () => {
  it('stores session material through the injected secure storage port', async () => {
    const ports = createWebPlatformPorts();
    const sessions = new SessionStore(ports.secureStorage);
    await sessions.writeTokens({
      accessToken: 'access-token-with-enough-characters',
      accessExpiresAt: '2099-01-01T00:00:00.000Z',
      refreshToken: 'refresh-token-with-enough-characters',
      refreshExpiresAt: '2099-02-01T00:00:00.000Z',
    });

    expect(await sessions.accessToken()).toBe('access-token-with-enough-characters');

    await sessions.writePendingInvite({
      code: 'office-pilot-invite-code-0001',
      roundId: null,
    });
    expect(await sessions.readPendingInvite()).toEqual({
      code: 'office-pilot-invite-code-0001',
      roundId: null,
    });
    await sessions.clearPendingInvite();
    expect(await sessions.readPendingInvite()).toBeNull();
  });

  it('opens browser WebSockets without React Native header options', () => {
    const constructorArguments: unknown[][] = [];
    class FakeWebSocket {
      readonly readyState = 0;
      onclose = null;
      onerror = null;
      onmessage = null;
      onopen = null;

      constructor(...args: unknown[]) {
        constructorArguments.push(args);
      }

      close() {}
      send() {}
    }
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const ports = createWebPlatformPorts();

    ports.socketTransport.open({
      accessToken: 'native-only-bearer-token',
      protocols: ['zombio.v1'],
      resumeToken: 'native-only-resume-token',
      url: 'wss://example.test/api/v1/ws',
    }) as SocketLike;

    expect(constructorArguments).toEqual([['wss://example.test/api/v1/ws', ['zombio.v1']]]);
    vi.unstubAllGlobals();
  });
});
