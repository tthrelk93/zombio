import type { OfficePilotPushPayload } from '@zombio/contracts';
import { useEffect, useRef, useState } from 'react';

import {
  ApiClient,
  type Account,
  type AdultEligibilityProof,
  type RoundList,
  type RoundState,
  type RuntimeConfiguration,
} from './api';
import { attestAdultEligibility } from './auth/adult-eligibility';
import { SessionStore } from './auth/session-store';
import { PlayerClientError, publicErrorMessage } from './errors';
import { applyRuntimeConfiguration, isAppVersionSupported, isTrustedJoinUrl } from './config';
import { createIdempotencyKey } from './ids';
import { getDefaultLocationController, LocationController } from './location/location-service';
import {
  configurePushPresentation,
  observePushPayloads,
  registerPushDevice,
} from './notifications';
import type { MobilePlatformPorts } from './platform/ports';
import { getMobilePlatformPorts } from './platform/runtime';
import { RoundSocket } from './realtime/round-socket';
import { BlockStore } from './state/block-store';
import {
  applyPolledProximityCapability,
  EMPTY_LIVE_ROUND,
  expireProximityCapability,
  parsePendingInviteLink,
  parseRoundInvite,
  type LiveRound,
} from './state/game-state';

const CONSENT_KEY = 'zombio.location-consent.v1';

export type ConnectionState = 'connected' | 'connecting' | 'offline' | 'recovering';
export type RoundSummary = RoundList['rounds'][number];
export type ReportCategory =
  'cheating' | 'harassment' | 'inappropriate_name' | 'other' | 'unsafe_behavior';

export interface RegistrationInput {
  readonly acceptsLegal: boolean;
  readonly acceptsLocation: boolean;
  readonly displayName: string;
  readonly email: string;
  readonly password: string;
}

export interface PlayerClientModel {
  readonly account: Account | null;
  readonly adultEligibilityReady: boolean;
  readonly busy: boolean;
  readonly connectionState: ConnectionState;
  readonly errorMessage: string | null;
  readonly inviteCode: string | null;
  readonly inviteRoundId: string | null;
  readonly liveRound: LiveRound;
  readonly locationConsent: boolean;
  readonly locationTracking: boolean;
  readonly notice: string | null;
  readonly pushEnabled: boolean;
  readonly ready: boolean;
  readonly rounds: readonly RoundSummary[];
  readonly runtimeConfiguration: RuntimeConfiguration | null;
  readonly clearAdultEligibilityProof: () => void;
  readonly clearMessages: () => void;
  readonly deleteAccount: () => Promise<void>;
  readonly enableAlerts: () => Promise<void>;
  readonly enableLocationConsent: () => Promise<boolean>;
  readonly forfeit: () => Promise<void>;
  readonly infect: () => Promise<void>;
  readonly joinRound: (roundId: string) => Promise<boolean>;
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
  readonly setRoundScreenActive: (active: boolean) => void;
  readonly startOrResumeTracking: () => Promise<void>;
  readonly stopTracking: () => Promise<void>;
  readonly verifyAdultEligibility: (dateOfBirth: string, confirmsAdult: boolean) => Promise<void>;
  readonly withdrawLocationConsent: () => Promise<void>;
}

interface PlayerClientRuntime {
  readonly api: ApiClient;
  readonly blocks: BlockStore;
  readonly location: LocationController;
  readonly ports: MobilePlatformPorts;
  readonly sessions: SessionStore;
}

function createPlayerClientRuntime(ports: MobilePlatformPorts): PlayerClientRuntime {
  const sessions = new SessionStore(ports.secureStorage);
  const api = new ApiClient(sessions);
  const defaultPorts = getMobilePlatformPorts();
  return {
    api,
    blocks: new BlockStore(ports.storage),
    location:
      ports === defaultPorts
        ? getDefaultLocationController()
        : new LocationController(ports, () => api),
    ports,
    sessions,
  };
}

export function usePlayerClient(
  injectedPorts: MobilePlatformPorts = getMobilePlatformPorts(),
): PlayerClientModel {
  const runtimeRef = useRef<PlayerClientRuntime | null>(null);
  runtimeRef.current ??= createPlayerClientRuntime(injectedPorts);
  const { api, blocks, location, ports, sessions } = runtimeRef.current;
  const socketRef = useRef<RoundSocket | null>(null);
  const liveRoundRef = useRef<LiveRound>(EMPTY_LIVE_ROUND);
  const adultEligibilityProofRef = useRef<AdultEligibilityProof | null>(null);
  const adultEligibilityProofGenerationRef = useRef(0);
  const [account, setAccount] = useState<Account | null>(null);
  const [adultEligibilityReady, setAdultEligibilityReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>('offline');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [inviteRoundId, setInviteRoundId] = useState<string | null>(null);
  const [liveRound, setLiveRound] = useState<LiveRound>(EMPTY_LIVE_ROUND);
  const [locationConsent, setLocationConsent] = useState(false);
  const [locationTracking, setLocationTracking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [rounds, setRounds] = useState<readonly RoundSummary[]>([]);
  const [roundScreenActive, setRoundScreenActive] = useState(false);
  const [runtimeConfiguration, setRuntimeConfiguration] = useState<RuntimeConfiguration | null>(
    null,
  );

  const commitLiveRound = (next: LiveRound): void => {
    liveRoundRef.current = next;
    setLiveRound(next);
  };

  const run = async (operation: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      await operation();
      return true;
    } catch (error) {
      setErrorMessage(publicErrorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const loadRounds = async (): Promise<void> => {
    const response = await api.listRounds();
    setRounds(response.rounds);
  };

  const applySnapshot = (snapshot: RoundState): void => {
    const current = liveRoundRef.current;
    const next = {
      ...EMPTY_LIVE_ROUND,
      ...(current.roundState?.round.id === snapshot.round.id
        ? {
            finalStand: current.finalStand,
            infection: current.infection,
            proximityExpiresAt: current.proximityExpiresAt,
            proximityToken: current.proximityToken,
            threatNearby: current.threatNearby,
          }
        : {}),
      roundState: snapshot,
    };
    commitLiveRound(next);
    socketRef.current?.start(snapshot.round.id, snapshot);
    if (snapshot.round.status === 'completed' || !snapshot.self) {
      void location.stop('round-ended').then(() => setLocationTracking(false));
    }
  };

  const loadAccount = async (): Promise<void> => {
    const [loadedAccount, roundList] = await Promise.all([api.getMe(), api.listRounds()]);
    setAccount(loadedAccount);
    setRounds(roundList.rounds);
  };

  useEffect(() => {
    configurePushPresentation(ports);
    socketRef.current = new RoundSocket(
      api,
      sessions,
      {
        onConnectionState: setConnectionState,
        onLiveRound: (next) => {
          commitLiveRound(next);
          if (next.roundState?.round.status === 'completed') {
            void location.stop('round-ended').then(() => setLocationTracking(false));
          }
        },
        onRoundEnded: () => {
          void location.stop('round-ended').then(() => setLocationTracking(false));
        },
      },
      undefined,
      ports.socketTransport,
    );

    let active = true;
    const bootstrap = async () => {
      await location.ensureInactiveAfterColdStart();
      const policy = applyRuntimeConfiguration(await api.getRuntimeConfiguration());
      if (
        !isAppVersionSupported(
          ports.appVersion.replace(/-web$/u, ''),
          policy.minimumSupportedAppVersion,
        )
      ) {
        throw new PlayerClientError('Update ZombIO before continuing.', {
          code: 'UNSAFE_CLIENT_VERSION',
        });
      }
      if (active) {
        setRuntimeConfiguration(policy);
        setLocationTracking(false);
      }
      const consent = await ports.storage.getItem(CONSENT_KEY);
      if (active) {
        setLocationConsent(consent === 'accepted');
      }
      const pendingInvite = await sessions.readPendingInvite();
      if (active && pendingInvite) {
        setInviteCode(pendingInvite.code);
        setInviteRoundId(pendingInvite.roundId);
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
    void bootstrap().catch((error) => {
      if (active) {
        setErrorMessage(publicErrorMessage(error));
        setReady(true);
      }
    });

    const readInvite = async (url: string | null) => {
      if (!url) {
        return;
      }
      if (!isTrustedJoinUrl(url)) {
        return;
      }
      const invite = parsePendingInviteLink(url);
      if (invite) {
        await sessions.writePendingInvite({
          code: invite.inviteCode,
          roundId: invite.roundId,
        });
        setInviteCode(invite.inviteCode);
        setInviteRoundId(invite.roundId);
      }
    };
    void ports.linking.getInitialUrl().then((url) => readInvite(url));
    const stopLinkingObserver = ports.linking.observe((url) => {
      void readInvite(url);
    });
    const stopLifecycleObserver = ports.lifecycle.observe((state) => {
      if (state === 'active') {
        socketRef.current?.reconnectNow();
      }
    });
    const stopPushObserver = observePushPayloads((payload) => {
      void handlePush(payload);
    }, ports);

    return () => {
      active = false;
      stopLinkingObserver();
      stopLifecycleObserver();
      stopPushObserver();
      socketRef.current?.stop();
      socketRef.current = null;
    };
  }, []);

  const handlePush = async (payload: OfficePilotPushPayload): Promise<void> => {
    if (payload.roundId === liveRoundRef.current.roundState?.round.id) {
      try {
        const snapshot = await api.getRound(payload.roundId);
        applySnapshot(snapshot);
      } catch {
        setConnectionState('offline');
      }
    }
  };

  useEffect(() => {
    const snapshot = liveRound.roundState;
    const shouldPoll =
      roundScreenActive &&
      snapshot?.round.status === 'active' &&
      snapshot.self?.state === 'zombie_active';
    if (!shouldPoll || !snapshot) {
      return;
    }

    let disposed = false;
    const poll = async () => {
      try {
        const response = await api.listNearbyTargets(snapshot.round.id);
        if (disposed) {
          return;
        }
        const target = response.targets.find(
          (candidate) => Date.parse(candidate.expiresAt) > Date.now(),
        );
        commitLiveRound(applyPolledProximityCapability(liveRoundRef.current, target ?? null));
      } catch {
        if (!disposed) {
          commitLiveRound(expireProximityCapability(liveRoundRef.current));
        }
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5_000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [
    roundScreenActive,
    liveRound.roundState?.round.id,
    liveRound.roundState?.round.status,
    liveRound.roundState?.self?.state,
  ]);

  useEffect(() => {
    if (!liveRound.proximityExpiresAt) {
      return;
    }
    const delay = Math.max(0, Date.parse(liveRound.proximityExpiresAt) - Date.now());
    const timer = setTimeout(() => {
      commitLiveRound(expireProximityCapability(liveRoundRef.current));
    }, delay + 10);
    return () => clearTimeout(timer);
  }, [liveRound.proximityExpiresAt]);

  const clearAdultEligibilityProof = (): void => {
    adultEligibilityProofGenerationRef.current += 1;
    adultEligibilityProofRef.current = null;
    setAdultEligibilityReady(false);
  };

  const verifyAdultEligibility = async (
    dateOfBirth: string,
    confirmsAdult: boolean,
  ): Promise<void> => {
    clearAdultEligibilityProof();
    const proofGeneration = adultEligibilityProofGenerationRef.current;
    await run(async () => {
      try {
        void attestAdultEligibility(dateOfBirth, confirmsAdult);
      } catch (error) {
        throw new PlayerClientError(
          error instanceof Error ? error.message : 'Enter a valid date of birth.',
          { code: 'VALIDATION_FAILED' },
        );
      }
      const proof = await api.createAdultEligibilityProof(dateOfBirth);
      if (proofGeneration !== adultEligibilityProofGenerationRef.current) {
        return;
      }
      adultEligibilityProofRef.current = proof;
      setAdultEligibilityReady(true);
      setNotice('Eligibility confirmed. Your birth date was cleared.');
    });
  };

  const register = async (input: RegistrationInput): Promise<void> => {
    await run(async () => {
      if (!input.acceptsLegal || !runtimeConfiguration) {
        throw new PlayerClientError('Accept the current terms and privacy policy first.', {
          code: 'CONSENT_REQUIRED',
        });
      }
      const proof = adultEligibilityProofRef.current;
      clearAdultEligibilityProof();
      if (!proof || Date.parse(proof.expiresAt) <= Date.now()) {
        throw new PlayerClientError('Verify adult eligibility before creating an account.', {
          code: 'VALIDATION_FAILED',
        });
      }
      const acceptedAt = new Date().toISOString();
      await api.createAccount({
        adultEligibilityToken: proof.adultEligibilityToken,
        displayName: input.displayName,
        email: input.email,
        password: input.password,
        legalAcceptance: {
          acceptedAt,
          termsVersion: runtimeConfiguration.termsVersion,
          privacyVersion: runtimeConfiguration.privacyVersion,
        },
        locationConsent: input.acceptsLocation ? { acceptedAt } : null,
      });
      await api.createSession({
        email: input.email,
        password: input.password,
        deviceId: await sessions.deviceId(),
      });
      await ports.storage.setItem(CONSENT_KEY, input.acceptsLocation ? 'accepted' : 'withdrawn');
      setLocationConsent(input.acceptsLocation);
      await loadAccount();
      setNotice('Account created. Tracking remains off until you explicitly start it.');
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
      setLocationTracking(false);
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

  const joinRound = async (roundId: string): Promise<boolean> => {
    return run(async () => {
      if (!locationConsent) {
        throw new PlayerClientError('Accept the location disclosure before joining.', {
          code: 'CONSENT_REQUIRED',
        });
      }
      const linkedInvite = parsePendingInviteLink(roundId);
      if (linkedInvite) {
        await sessions.writePendingInvite({
          code: linkedInvite.inviteCode,
          roundId: linkedInvite.roundId,
        });
        setInviteCode(linkedInvite.inviteCode);
        setInviteRoundId(linkedInvite.roundId);
      }
      const parsedInvite = parseRoundInvite(roundId);
      const resolvedRoundId = linkedInvite?.roundId ?? parsedInvite?.roundId ?? null;
      if (!resolvedRoundId) {
        throw new PlayerClientError('Select the invited round from the list to continue.', {
          code: 'VALIDATION_FAILED',
        });
      }
      const resolvedInviteCode =
        linkedInvite?.inviteCode ??
        parsedInvite?.inviteCode ??
        (inviteRoundId === null || inviteRoundId === resolvedRoundId ? inviteCode : null);
      if (!resolvedInviteCode) {
        throw new PlayerClientError('Open a valid round invitation before joining.', {
          code: 'VALIDATION_FAILED',
        });
      }
      await api.joinRound(resolvedRoundId, {
        idempotencyKey: createIdempotencyKey('join-round'),
        inviteCode: resolvedInviteCode,
      });
      const snapshot = await api.getRound(resolvedRoundId);
      applySnapshot(snapshot);
      await sessions.clearPendingInvite();
      setInviteCode(null);
      setInviteRoundId(null);
      setNotice(
        snapshot.round.status === 'active'
          ? 'Joined. Use Start tracking when you are ready to participate.'
          : 'Joined. Tracking stays off until the round is active and you start it.',
      );
    });
  };

  const startOrResumeTracking = async (): Promise<void> => {
    await run(async () => {
      const snapshot = liveRoundRef.current.roundState;
      if (snapshot?.round.status !== 'active' || !snapshot.self) {
        throw new PlayerClientError('Open a joined active round first.', {
          code: 'ROUND_NOT_ACTIVE',
        });
      }
      if (!locationConsent) {
        throw new PlayerClientError('Accept the location disclosure before tracking.', {
          code: 'CONSENT_REQUIRED',
        });
      }
      const permission = await location.start(snapshot.round.id);
      if (!permission.granted) {
        throw new PlayerClientError('Location permission was not granted.', {
          code: 'LOCATION_PERMISSION_REQUIRED',
        });
      }
      setLocationTracking(true);
      setNotice('Tracking started for this active round. You can stop it at any time.');
    });
  };

  const stopTracking = async (): Promise<void> => {
    await run(async () => {
      await location.stop('manual');
      setLocationTracking(false);
      setNotice('Tracking stopped. Use Resume tracking to continue this round.');
    });
  };

  const enableAlerts = async (): Promise<void> => {
    await run(async () => {
      const result = await registerPushDevice(api, sessions, ports);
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
      const attemptId =
        liveRound.infection?.attemptId ?? liveRound.roundState?.self?.infectionAttemptId;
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
      const roundId = liveRoundRef.current.roundState?.round.id;
      if (!roundId) {
        throw new PlayerClientError('That action is not available now.', { code: 'UNKNOWN' });
      }
      socketRef.current?.stop();
      await location.stop('forfeit');
      setLocationTracking(false);
      setConnectionState('offline');
      await api.forfeitRound(roundId, {
        reason: 'player_request',
        idempotencyKey: createIdempotencyKey('forfeit-round'),
      });
      liveRoundRef.current = EMPTY_LIVE_ROUND;
      setLiveRound(EMPTY_LIVE_ROUND);
      setNotice('Forfeit accepted by the server. Location tracking stopped.');
    });
  };

  const withdrawLocationConsent = async (): Promise<void> => {
    await run(async () => {
      socketRef.current?.stop();
      await location.stop('consent-withdrawn');
      setLocationTracking(false);
      await ports.storage.setItem(CONSENT_KEY, 'withdrawn');
      setLocationConsent(false);
      setConnectionState('offline');
      await api.withdrawConsent({
        consent: 'location_processing',
        idempotencyKey: createIdempotencyKey('withdraw-location-consent'),
      });
      setNotice('Location consent withdrawal accepted. Tracking stopped.');
    });
  };

  const enableLocationConsent = async (): Promise<boolean> => {
    return run(async () => {
      if (!runtimeConfiguration) {
        throw new PlayerClientError('The current privacy policy is unavailable.', {
          code: 'NETWORK',
        });
      }
      await api.setLocationConsent({
        acceptedAt: new Date().toISOString(),
        privacyVersion: runtimeConfiguration.privacyVersion,
        idempotencyKey: createIdempotencyKey('location-consent'),
      });
      await ports.storage.setItem(CONSENT_KEY, 'accepted');
      setLocationConsent(true);
      setNotice('Location consent accepted. Tracking still requires an explicit Start action.');
    });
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
        setLocationTracking(false);
        setConnectionState('offline');
        await api.createSafetyBlock({
          blockedPlayerId: playerId,
          idempotencyKey: createIdempotencyKey('safety-block'),
        });
        liveRoundRef.current = EMPTY_LIVE_ROUND;
        setLiveRound(EMPTY_LIVE_ROUND);
      }
      await api.reportPlayer({
        reportedPlayerId: playerId,
        roundId,
        category,
        description,
        idempotencyKey: createIdempotencyKey('abuse-report'),
      });
      setNotice(block ? 'Report and safety block accepted. Tracking stopped.' : 'Report received.');
    });
  };

  const deleteAccount = async (): Promise<void> => {
    await run(async () => {
      socketRef.current?.stop();
      await location.stop('deletion');
      setLocationTracking(false);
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
    adultEligibilityReady,
    busy,
    connectionState,
    errorMessage,
    inviteCode,
    inviteRoundId,
    liveRound,
    locationConsent,
    locationTracking,
    notice,
    pushEnabled,
    ready,
    rounds,
    runtimeConfiguration,
    clearAdultEligibilityProof,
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
    refreshRounds: async () => {
      await run(loadRounds);
    },
    register,
    reportAndBlock,
    reverseInfection,
    setRoundScreenActive,
    startOrResumeTracking,
    stopTracking,
    verifyAdultEligibility,
    withdrawLocationConsent,
  };
}
