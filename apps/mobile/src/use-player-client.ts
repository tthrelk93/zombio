import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PushPayload } from '@zombio/contracts';
import { AppState, Linking } from 'react-native';
import { useEffect, useRef, useState } from 'react';

import {
  ApiClient,
  type Account,
  type RoundList,
  type RoundState,
} from './api';
import { SessionStore } from './auth/session-store';
import { PlayerClientError, publicErrorMessage } from './errors';
import { createIdempotencyKey } from './ids';
import { LocationController } from './location/location-service';
import { observePushPayloads, registerPushDevice } from './notifications';
import { RoundSocket } from './realtime/round-socket';
import { BlockStore } from './state/block-store';
import {
  EMPTY_LIVE_ROUND,
  parseInviteRoundId,
  type LiveRound,
} from './state/game-state';

const CONSENT_KEY = 'zombio.location-consent.v1';

export type ConnectionState = 'connected' | 'connecting' | 'offline' | 'recovering';
export type RoundSummary = RoundList['rounds'][number];
export type ReportCategory =
  | 'cheating'
  | 'harassment'
  | 'inappropriate_name'
  | 'other'
  | 'unsafe_behavior';

export interface RegistrationInput {
  readonly displayName: string;
  readonly email: string;
  readonly password: string;
}

export interface PlayerClientModel {
  readonly account: Account | null;
  readonly busy: boolean;
  readonly connectionState: ConnectionState;
  readonly errorMessage: string | null;
  readonly inviteRoundId: string | null;
  readonly liveRound: LiveRound;
  readonly locationConsent: boolean;
  readonly notice: string | null;
  readonly pushEnabled: boolean;
  readonly ready: boolean;
  readonly rounds: readonly RoundSummary[];
  readonly clearMessages: () => void;
  readonly deleteAccount: () => Promise<void>;
  readonly enableAlerts: () => Promise<void>;
  readonly enableLocationConsent: () => Promise<void>;
  readonly forfeit: () => Promise<void>;
  readonly infect: () => Promise<void>;
  readonly joinRound: (roundId: string) => Promise<void>;
  readonly logIn: (email: string, password: string) => Promise<void>;
  readonly logOut: () => Promise<void>;
  readonly openRound: (roundId: string) => Promise<void>;
  readonly refreshRounds: () => Promise<void>;
  readonly register: (input: RegistrationInput) => Promise<void>;
  readonly reportAndBlock: (
    playerId: string,
    category: ReportCategory,
    description: string,
    block: boolean,
  ) => Promise<void>;
  readonly reverseInfection: () => Promise<void>;
  readonly withdrawLocationConsent: () => Promise<void>;
}

export function usePlayerClient(): PlayerClientModel {
  const sessions = useRef(new SessionStore()).current;
  const api = useRef(new ApiClient(sessions)).current;
  const location = useRef(new LocationController()).current;
  const blocks = useRef(new BlockStore()).current;
  const socketRef = useRef<RoundSocket | null>(null);
  const liveRoundRef = useRef<LiveRound>(EMPTY_LIVE_ROUND);
  const [account, setAccount] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>('offline');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [inviteRoundId, setInviteRoundId] = useState<string | null>(null);
  const [liveRound, setLiveRound] = useState<LiveRound>(EMPTY_LIVE_ROUND);
  const [locationConsent, setLocationConsent] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [rounds, setRounds] = useState<readonly RoundSummary[]>([]);

  const run = async (operation: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      await operation();
    } catch (error) {
      setErrorMessage(publicErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const loadRounds = async (): Promise<void> => {
    const response = await api.listRounds();
    setRounds(response.rounds);
  };

  const applySnapshot = (snapshot: RoundState): void => {
    const next = { ...EMPTY_LIVE_ROUND, roundState: snapshot };
    liveRoundRef.current = next;
    setLiveRound(next);
    socketRef.current?.start(snapshot.round.id, snapshot);
  };

  const loadAccount = async (): Promise<void> => {
    const [loadedAccount, roundList] = await Promise.all([api.getMe(), api.listRounds()]);
    setAccount(loadedAccount);
    setRounds(roundList.rounds);
  };

  useEffect(() => {
    socketRef.current = new RoundSocket(api, sessions, {
      onConnectionState: setConnectionState,
      onLiveRound: (next) => {
        liveRoundRef.current = next;
        setLiveRound(next);
        if (next.roundState?.round.status === 'completed') {
          void location.stop('round-ended');
        }
      },
      onRoundEnded: () => {
        void location.stop('round-ended');
      },
    });

    let active = true;
    const bootstrap = async () => {
      const consent = await AsyncStorage.getItem(CONSENT_KEY);
      if (active) {
        setLocationConsent(consent !== 'withdrawn');
      }
      if (await sessions.readTokens()) {
        try {
          await loadAccount();
        } catch {
          await sessions.clear();
        }
      }
      if (active) {
        setReady(true);
      }
    };
    void bootstrap();

    const readInvite = (url: string | null) => {
      if (!url) {
        return;
      }
      const roundId = parseInviteRoundId(url);
      if (roundId) {
        setInviteRoundId(roundId);
      }
    };
    void Linking.getInitialURL().then(readInvite);
    const linkingSubscription = Linking.addEventListener('url', ({ url }) => readInvite(url));
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        socketRef.current?.reconnectNow();
      }
    });
    const stopPushObserver = observePushPayloads((payload) => {
      void handlePush(payload);
    });

    return () => {
      active = false;
      linkingSubscription.remove();
      appStateSubscription.remove();
      stopPushObserver();
      socketRef.current?.stop();
      socketRef.current = null;
    };
  }, []);

  const handlePush = async (payload: PushPayload): Promise<void> => {
    if (payload.roundId === liveRoundRef.current.roundState?.round.id) {
      try {
        const snapshot = await api.getRound(payload.roundId);
        applySnapshot(snapshot);
      } catch {
        setConnectionState('offline');
      }
    }
  };

  const register = async (input: RegistrationInput): Promise<void> => {
    await run(async () => {
      await api.createAccount({
        ...input,
        consent: {
          termsVersion: '1',
          privacyVersion: '1',
          locationProcessingAcceptedAt: new Date().toISOString(),
        },
      });
      await api.createSession({
        email: input.email,
        password: input.password,
        deviceId: await sessions.deviceId(),
      });
      await AsyncStorage.setItem(CONSENT_KEY, 'accepted');
      setLocationConsent(true);
      await loadAccount();
      setNotice('Account created. Location remains off until you join an active round.');
    });
  };

  const logIn = async (email: string, password: string): Promise<void> => {
    await run(async () => {
      await api.createSession({ email, password, deviceId: await sessions.deviceId() });
      await loadAccount();
      setNotice('Signed in.');
    });
  };

  const logOut = async (): Promise<void> => {
    await run(async () => {
      socketRef.current?.stop();
      await location.stop('logout');
      try {
        await api.deleteSession();
      } finally {
        await sessions.clear();
        setAccount(null);
        liveRoundRef.current = EMPTY_LIVE_ROUND;
        setLiveRound(EMPTY_LIVE_ROUND);
        setRounds([]);
        setConnectionState('offline');
      }
    });
  };

  const openRound = async (roundId: string): Promise<void> => {
    await run(async () => {
      const snapshot = await api.getRound(roundId);
      applySnapshot(snapshot);
    });
  };

  const joinRound = async (roundId: string): Promise<void> => {
    await run(async () => {
      if (!locationConsent) {
        throw new PlayerClientError('Accept the location disclosure before joining.', {
          code: 'CONSENT_REQUIRED',
        });
      }
      await api.joinRound(roundId, { idempotencyKey: createIdempotencyKey('join-round') });
      const snapshot = await api.getRound(roundId);
      applySnapshot(snapshot);
      if (snapshot.round.status === 'active') {
        const permission = await location.start(roundId);
        if (!permission.granted) {
          throw new PlayerClientError(
            'Location access is required during an active round. You are joined, but tracking is off.',
            { code: 'LOCATION_PERMISSION_REQUIRED' },
          );
        }
      }
      setInviteRoundId(null);
      setNotice(
        snapshot.round.status === 'active'
          ? 'Joined. Location uploads stop automatically when participation ends.'
          : 'Joined. Location will stay off until the round becomes active.',
      );
    });
  };

  const enableAlerts = async (): Promise<void> => {
    await run(async () => {
      const result = await registerPushDevice(api, sessions);
      if (!result.granted) {
        throw new PlayerClientError(
          result.reason === 'simulator'
            ? 'Push alerts require a physical development-build device.'
            : 'Notification permission was not granted.',
          { code: 'UNKNOWN' },
        );
      }
      setPushEnabled(true);
      setNotice('Game alerts are enabled.');
    });
  };

  const infect = async (): Promise<void> => {
    await run(async () => {
      const roundId = liveRound.roundState?.round.id;
      const token = liveRound.proximityToken;
      if (!roundId || !token) {
        throw new PlayerClientError('That action is not available now.', { code: 'UNKNOWN' });
      }
      await api.startInfection(roundId, {
        proximityToken: token,
        idempotencyKey: createIdempotencyKey('infect'),
      });
      applySnapshot(await api.getRound(roundId));
      setNotice('Infection attempt accepted by the server.');
    });
  };

  const reverseInfection = async (): Promise<void> => {
    await run(async () => {
      const roundId = liveRound.roundState?.round.id;
      const attemptId = liveRound.infection?.attemptId ?? liveRound.roundState?.self?.infectionAttemptId;
      if (!roundId || !attemptId) {
        throw new PlayerClientError('That action is not available now.', { code: 'UNKNOWN' });
      }
      await api.reverseInfection(attemptId, {
        idempotencyKey: createIdempotencyKey('reverse-infection'),
      });
      applySnapshot(await api.getRound(roundId));
      setNotice('Infection reversed. Immunity begins at the server acceptance time.');
    });
  };

  const forfeit = async (): Promise<void> => {
    await run(async () => {
      socketRef.current?.stop();
      await location.stop('forfeit');
      liveRoundRef.current = EMPTY_LIVE_ROUND;
      setLiveRound(EMPTY_LIVE_ROUND);
      setConnectionState('offline');
      setNotice('Forfeit recorded on this device. Location tracking stopped.');
    });
  };

  const withdrawLocationConsent = async (): Promise<void> => {
    await run(async () => {
      await location.stop('consent-withdrawn');
      await AsyncStorage.setItem(CONSENT_KEY, 'withdrawn');
      setLocationConsent(false);
      setNotice('Location consent withdrawn. Tracking stopped.');
    });
  };

  const enableLocationConsent = async (): Promise<void> => {
    await AsyncStorage.setItem(CONSENT_KEY, 'accepted');
    setLocationConsent(true);
    setNotice('Location consent accepted. Permission is requested only when you join an active round.');
  };

  const reportAndBlock = async (
    playerId: string,
    category: ReportCategory,
    description: string,
    block: boolean,
  ): Promise<void> => {
    await run(async () => {
      const roundId = liveRound.roundState?.round.id ?? null;
      if (block) {
        await blocks.block(playerId);
        socketRef.current?.stop();
        await location.stop('blocked');
        liveRoundRef.current = EMPTY_LIVE_ROUND;
        setLiveRound(EMPTY_LIVE_ROUND);
        setConnectionState('offline');
      }
      await api.reportPlayer({
        reportedPlayerId: playerId,
        roundId,
        category,
        description,
        idempotencyKey: createIdempotencyKey('abuse-report'),
      });
      setNotice(
        block
          ? 'Report received and the player was blocked on this device. Tracking stopped.'
          : 'Report received.',
      );
    });
  };

  const deleteAccount = async (): Promise<void> => {
    await run(async () => {
      socketRef.current?.stop();
      await location.stop('deletion');
      await api.deleteAccount();
      await sessions.clear();
      setAccount(null);
      liveRoundRef.current = EMPTY_LIVE_ROUND;
      setLiveRound(EMPTY_LIVE_ROUND);
      setRounds([]);
      setConnectionState('offline');
      setNotice('Deletion requested. Location tracking and this session are stopped.');
    });
  };

  return {
    account,
    busy,
    connectionState,
    errorMessage,
    inviteRoundId,
    liveRound,
    locationConsent,
    notice,
    pushEnabled,
    ready,
    rounds,
    clearMessages: () => {
      setErrorMessage(null);
      setNotice(null);
    },
    deleteAccount,
    enableAlerts,
    enableLocationConsent,
    forfeit,
    infect,
    joinRound,
    logIn,
    logOut,
    openRound,
    refreshRounds: () => run(loadRounds),
    register,
    reportAndBlock,
    reverseInfection,
    withdrawLocationConsent,
  };
}
