import { ClientSubscribeRoundMessageSchema, ServerWebSocketMessageSchema } from '@zombio/contracts';

import { type ApiClient, type RoundState } from '../api';
import { type SessionStore } from '../auth/session-store';
import { resolveWebSocketUrl } from '../config';
import { createRequestId } from '../ids';
import {
  applyServerMessage,
  EMPTY_LIVE_ROUND,
  hasRevisionGap,
  type LiveRound,
  messageRevision,
} from '../state/game-state';

type ConnectionState = 'connected' | 'connecting' | 'offline' | 'recovering';

interface ReactNativeWebSocketOptions {
  readonly headers?: Readonly<Record<string, string>>;
}

type ReactNativeWebSocketConstructor = new (
  url: string,
  protocols?: string | readonly string[],
  options?: ReactNativeWebSocketOptions,
) => WebSocket;

export interface RoundSocketCallbacks {
  readonly onConnectionState: (state: ConnectionState) => void;
  readonly onLiveRound: (round: LiveRound) => void;
  readonly onRoundEnded: () => void;
}

const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

export class RoundSocket {
  private live: LiveRound = EMPTY_LIVE_ROUND;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private roundId: string | null = null;
  private seenEventIds = new Set<string>();
  private socket: WebSocket | null = null;
  private stopped = true;

  constructor(
    private readonly api: ApiClient,
    private readonly sessions: SessionStore,
    private readonly callbacks: RoundSocketCallbacks,
    private readonly baseUrl?: string,
  ) {}

  start(roundId: string, initialState: RoundState): void {
    this.stop();
    this.stopped = false;
    this.roundId = roundId;
    this.live = { ...EMPTY_LIVE_ROUND, roundState: initialState };
    this.callbacks.onLiveRound(this.live);
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.roundId = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      socket.close(1000, 'client stopped');
    }
  }

  reconnectNow(): void {
    if (this.stopped || !this.roundId) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close(4000, 'client reconnect');
      this.socket = null;
    }
    void this.connect();
  }

  private async connect(): Promise<void> {
    const roundId = this.roundId;
    if (this.stopped || !roundId || this.socket) {
      return;
    }
    this.callbacks.onConnectionState(this.reconnectAttempt === 0 ? 'connecting' : 'recovering');

    try {
      if (!(await this.sessions.hasFreshAccessToken())) {
        await this.api.refreshSession();
      }
      const accessToken = await this.sessions.accessToken();
      if (!accessToken || this.stopped || roundId !== this.roundId) {
        this.callbacks.onConnectionState('offline');
        return;
      }
      const resumeToken = await this.sessions.readResumeToken(roundId);
      const SocketConstructor = WebSocket as unknown as ReactNativeWebSocketConstructor;
      const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
      if (resumeToken) {
        headers['X-Zombio-Resume-Token'] = resumeToken;
      }
      const socket = new SocketConstructor(resolveWebSocketUrl(this.baseUrl), ['zombio.v1'], {
        headers,
      });
      this.socket = socket;

      socket.onopen = () => {
        this.reconnectAttempt = 0;
        this.callbacks.onConnectionState('connected');
      };
      socket.onmessage = (event) => {
        void this.handleMessage(event.data);
      };
      socket.onerror = () => {
        this.callbacks.onConnectionState('offline');
      };
      socket.onclose = () => {
        if (this.socket === socket) {
          this.socket = null;
        }
        this.callbacks.onConnectionState('offline');
        this.scheduleReconnect();
      };
    } catch {
      this.callbacks.onConnectionState('offline');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer || !this.roundId) {
      return;
    }
    const index = Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1);
    const delay = RECONNECT_DELAYS_MS[index] ?? RECONNECT_DELAYS_MS.at(-1) ?? 15_000;
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private async handleMessage(raw: unknown): Promise<void> {
    if (typeof raw !== 'string') {
      return;
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = ServerWebSocketMessageSchema.safeParse(decoded);
    if (!parsed.success || this.seenEventIds.has(parsed.data.eventId)) {
      return;
    }
    this.seenEventIds.add(parsed.data.eventId);
    if (this.seenEventIds.size > 500) {
      this.seenEventIds = new Set([...this.seenEventIds].slice(-250));
    }

    if (parsed.data.type === 'connection.ready') {
      const roundId = this.roundId;
      if (!roundId) {
        return;
      }
      await this.sessions.writeResumeToken(roundId, parsed.data.resumeToken);
      this.sendSubscription();
      return;
    }

    const revision = messageRevision(parsed.data);
    const currentRevision = this.live.roundState?.revision ?? null;
    if (revision !== null && hasRevisionGap(currentRevision, revision)) {
      await this.recoverSnapshot();
    }

    this.live = applyServerMessage(this.live, parsed.data);
    this.callbacks.onLiveRound(this.live);
    if (parsed.data.type === 'round.ended') {
      this.callbacks.onRoundEnded();
    }
  }

  private sendSubscription(): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.roundId) {
      return;
    }
    const message = ClientSubscribeRoundMessageSchema.parse({
      version: 1,
      requestId: createRequestId('round-subscribe'),
      type: 'round.subscribe',
      roundId: this.roundId,
      afterRevision: this.live.roundState?.revision ?? null,
    });
    this.socket.send(JSON.stringify(message));
  }

  private async recoverSnapshot(): Promise<void> {
    const roundId = this.roundId;
    if (!roundId) {
      return;
    }
    this.callbacks.onConnectionState('recovering');
    try {
      const snapshot = await this.api.getRound(roundId);
      if (roundId !== this.roundId) {
        return;
      }
      this.live = { ...this.live, roundState: snapshot };
      this.callbacks.onLiveRound(this.live);
      this.callbacks.onConnectionState('connected');
    } catch {
      this.callbacks.onConnectionState('offline');
    }
  }
}

