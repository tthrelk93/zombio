import { createHash } from 'node:crypto';

import {
  createDatabase,
  createPostgresAdminSimulationRepository,
  createPostgresGameRuntimeRepository,
  migrate,
  PostgresNotificationRepository,
  ProximitySafetyRepository,
} from '@zombio/database';
import { DeterministicGameEngine } from '@zombio/game-engine';
import {
  LocationIngestionService,
  RedisAlertThrottle,
  RedisTransientLocationStore,
  TimeAlignedProximityVerifier,
  type RedisLocationClient,
} from '@zombio/location';
import {
  ExpoDevelopmentNotificationProvider,
  type NotificationProvider,
} from '@zombio/notifications';
import pg from 'pg';
import { createClient } from 'redis';

import { GameDeadlineRecovery, GameTimerWorker, RedisGameTimerStore } from '../jobs';
import {
  createDeletionWorker,
  createRestoreReplayWorker,
  createRetentionWorker,
  startMaintenanceScheduler,
  type DeletionWorkerStore,
  type MaintenanceSchedulerHandle,
  type RetentionWorkerStore,
} from '../maintenance';
import {
  AccountService,
  type AccountStore,
  type DeviceRegistrationInput,
} from '../modules/accounts';
import {
  AdultEligibilityProofService,
  type AdultEligibilityVerifier,
} from '../modules/accounts/eligibility';
import {
  AdministratorAccess,
  AdminService,
  type RoundOperationsStore,
} from '../modules/admin';
import {
  AccessTokenSigner,
  Argon2idPasswordHasher,
  AuthService,
  RefreshTokenCodec,
  type AuthStore,
  type Clock,
  type SessionPrincipal,
} from '../modules/auth';
import { ApiModuleError } from '../modules/auth/errors';
import {
  DeletionService,
  InMemoryPublicDeletionRateLimiter,
  ResendDeletionEmailSender,
  type DeletionEmailSender,
  type PublicDeletionStore,
} from '../modules/deletion';
import { GameRealtimeHub, GameRuntimeService } from '../modules/game';
import {
  AuthenticatedLocationIngestionService,
  LocationDataPolicy,
  PostgresLocationAuthority,
  PrivacySafeNearbyAlertSink,
  ProximityApplicationService,
} from '../modules/location';
import {
  AesGcmPushTokenProtector,
  DeviceTokenService,
  InactiveDeviceSessionError,
  InvalidExpoPushTokenError,
  NotificationWorker,
} from '../modules/notifications';
import {
  AdminElevationTokens,
  PasskeyService,
  SimpleWebAuthnProvider,
  type PasskeyStore,
  type WebAuthnProvider,
} from '../modules/passkeys';
import { RoundService, type RoundStore } from '../modules/rounds';
import { RuntimeConfigurationService } from '../modules/runtime-config';
import { IncidentReportService } from '../modules/safety';
import { SimulationService } from '../modules/simulation';
import { writeApiOperationalFailure } from '../operational-events';
import type { ApiCompositionConfig } from './config';

const { Pool } = pg;

type AccountLifecycleRepository = AccountStore & AuthStore & RoundStore;
type DeletionRetentionRepository = PublicDeletionStore & DeletionWorkerStore & RetentionWorkerStore;

interface DatabaseProviderFactories {
  readonly createAccountLifecycle: (
    database: ReturnType<typeof createDatabase>,
  ) => AccountLifecycleRepository;
  readonly createDeletionRetention: (
    database: ReturnType<typeof createDatabase>,
  ) => DeletionRetentionRepository;
  readonly createPasskeys: (pool: pg.Pool) => PasskeyStore;
  readonly createRoundOperations: (
    pool: pg.Pool,
    options: { readonly privacyVersion: string; readonly termsVersion: string },
  ) => RoundOperationsStore;
}

function requireProviderFactory<T>(module: unknown, name: string): T {
  if (typeof module !== 'object' || module === null) {
    throw new Error('Integrated database provider module is unavailable');
  }
  const factory = (module as Record<string, unknown>)[name];
  if (typeof factory !== 'function') {
    throw new Error('Integrated database provider factory is unavailable');
  }
  return factory as T;
}

async function loadDatabaseProviderFactories(): Promise<DatabaseProviderFactories> {
  // The provider package intentionally exposes only its stable public surface. This node owns
  // the composition boundary, so it loads the integrated factories without widening that API.
  const repositories = new URL(
    '../../../../packages/database/src/repositories/',
    import.meta.url,
  );
  const [account, deletion, passkeys, roundOperations] = await Promise.all([
    import(new URL('account-lifecycle.ts', repositories).href),
    import(new URL('deletion-retention.ts', repositories).href),
    import(new URL('passkeys.ts', repositories).href),
    import(new URL('round-operations.ts', repositories).href),
  ]);
  return {
    createAccountLifecycle: requireProviderFactory(
      account,
      'createPostgresAccountLifecycleRepository',
    ),
    createDeletionRetention: requireProviderFactory(
      deletion,
      'createPostgresDeletionRetentionRepository',
    ),
    createPasskeys: requireProviderFactory(passkeys, 'createPostgresPasskeyRepository'),
    createRoundOperations: requireProviderFactory(
      roundOperations,
      'createPostgresRoundOperationsRepository',
    ),
  };
}

export interface NearbyTarget {
  readonly expiresAt: string;
  readonly proximityToken: string;
}

export interface ApiComposition {
  readonly accounts: AccountService;
  readonly admin: AdminService;
  readonly auth: AuthService;
  readonly clock: Clock;
  readonly deletion: DeletionService;
  readonly devices: DeviceTokenService;
  readonly elevation: AdminElevationTokens;
  readonly game: GameRuntimeService;
  readonly locations: AuthenticatedLocationIngestionService;
  readonly passkeys: PasskeyService;
  readonly proximity: ProximityApplicationService;
  readonly realtime: GameRealtimeHub;
  readonly reports: IncidentReportService;
  readonly rounds: RoundService;
  readonly runtimeConfiguration: RuntimeConfigurationService;
  readonly simulation: SimulationService;
  close(): Promise<void>;
  createSafetyBlock(
    principal: SessionPrincipal,
    blockedPlayerId: string,
    idempotencyKey: string,
  ): Promise<{
    readonly blockId: string;
    readonly blockedPlayerId: string;
    readonly blockerPlayerId: string;
    readonly createdAt: string;
  }>;
  health(): Promise<void>;
  listNearbyTargets(roundId: string, principal: SessionPrincipal): Promise<readonly NearbyTarget[]>;
  locationPlatform(accountId: string): Promise<'ios' | 'android'>;
  runDeletionBatch(): Promise<number>;
  runRestoreReplay(): Promise<{ readonly deletionReplays: number }>;
}

export interface CreateApiCompositionOptions {
  readonly clock?: Clock;
  readonly deletionEmail?: DeletionEmailSender;
  readonly notificationProvider?: NotificationProvider;
  readonly runMigrations?: boolean;
  readonly startWorkers?: boolean;
  readonly webauthn?: WebAuthnProvider;
}

class DeviceAwareAccountService extends AccountService {
  constructor(
    dependencies: ConstructorParameters<typeof AccountService>[0],
    options: ConstructorParameters<typeof AccountService>[1],
    private readonly devices: DeviceTokenService,
  ) {
    super(dependencies, options);
  }

  override async registerDevice(
    accountId: string,
    pathDeviceId: string,
    input: DeviceRegistrationInput,
  ) {
    if (pathDeviceId !== input.deviceId) {
      throw new ApiModuleError('VALIDATION_FAILED', 'Path and body device IDs must match', 400);
    }
    try {
      return await this.devices.register({ accountId, ...input });
    } catch (error) {
      if (error instanceof InvalidExpoPushTokenError) {
        throw new ApiModuleError('VALIDATION_FAILED', 'Only Expo push tokens can be registered', 400);
      }
      if (error instanceof InactiveDeviceSessionError) {
        throw new ApiModuleError(
          'CONFLICT',
          'Push tokens require an active device session',
          409,
        );
      }
      throw error;
    }
  }
}

function derivedElevationKey(accessTokenKey: Uint8Array): Uint8Array {
  return createHash('sha256')
    .update(accessTokenKey)
    .update('zombio-admin-elevation-v1', 'utf8')
    .digest();
}

function unavailableDeletionEmail(): DeletionEmailSender {
  return {
    async sendVerification() {
      throw new Error('Deletion verification email is not configured');
    },
  };
}

export async function createApiComposition(
  config: ApiCompositionConfig,
  options: CreateApiCompositionOptions = {},
): Promise<ApiComposition> {
  if (options.runMigrations !== false) {
    const migrationDatabaseUrl =
      config.migrationDatabaseUrl ??
      (config.environment === 'development' ? config.databaseUrl : undefined);
    if (migrationDatabaseUrl === undefined) {
      throw new Error('Production migrations require a separate migration database identity');
    }
    await migrate(migrationDatabaseUrl);
  }
  const providers = await loadDatabaseProviderFactories();

  const clock = options.clock ?? { now: () => new Date() };
  const pool = new Pool({ connectionString: config.databaseUrl, max: 12 });
  const database = createDatabase(pool);
  const legacyRedisUrl = config.redisUrl ?? 'redis://127.0.0.1:6379';
  const locationRedis = createClient({ url: config.locationRedisUrl ?? legacyRedisUrl });
  const runtimeRedis = createClient({ url: config.runtimeRedisUrl ?? legacyRedisUrl });
  try {
    await Promise.all([locationRedis.connect(), runtimeRedis.connect()]);
  } catch (error) {
    await Promise.all([
      locationRedis.isOpen ? locationRedis.quit().catch(() => undefined) : Promise.resolve(),
      runtimeRedis.isOpen ? runtimeRedis.quit().catch(() => undefined) : Promise.resolve(),
      pool.end().catch(() => undefined),
    ]);
    throw error;
  }

  const identity = providers.createAccountLifecycle(database);
  const deletionRepository = providers.createDeletionRetention(database);
  const gameRepository = createPostgresGameRuntimeRepository(pool, new DeterministicGameEngine());
  const adminRepository = createPostgresAdminSimulationRepository(
    pool,
    gameRepository,
    config.environment,
  );
  const roundOperations = providers.createRoundOperations(pool, config.policy);
  const passkeyRepository = providers.createPasskeys(pool);
  const safetyRepository = new ProximitySafetyRepository(database);
  const notificationRepository = new PostgresNotificationRepository(database);
  const passwords = new Argon2idPasswordHasher();
  const pushTokens = new AesGcmPushTokenProtector(config.pushTokenKey);
  const eligibility: AdultEligibilityVerifier = new AdultEligibilityProofService(
    config.eligibilityTokenKey,
    clock,
    { policyVersion: config.policy.adultEligibilityVersion },
  );
  const consent = {
    privacyVersion: config.policy.privacyVersion,
    termsVersion: config.policy.termsVersion,
  };
  const locationClient: RedisLocationClient = {
    del: (keys) => locationRedis.del(typeof keys === 'string' ? keys : [...keys]),
    get: (key) => locationRedis.get(key),
    scanIterator: (scanOptions) => locationRedis.scanIterator(scanOptions),
    set: (key, value, setOptions) => locationRedis.set(key, value, setOptions),
  };
  const transientLocations = new RedisTransientLocationStore(locationClient);
  const locationPolicy = new LocationDataPolicy(
    transientLocations,
    new PostgresLocationAuthority(pool, consent),
  );
  await locationPolicy.reconcile();
  let reconcileAfterReady = true;
  locationRedis.on('ready', () => {
    if (!reconcileAfterReady) return;
    void locationPolicy
      .reconcile()
      .catch(() => writeApiOperationalFailure('location-reconciliation'));
  });
  const publicRuntime =
    config.runtime ??
    ({
      adminBaseUrl: 'http://127.0.0.1:5173',
      apiBaseUrl: `http://127.0.0.1:${config.port}`,
      environment: 'development',
      minimumSupportedAppVersion: '0.1.0',
      publicBaseUrl: 'http://127.0.0.1:4173',
    } as const);
  const auth = new AuthService(
    {
      accessTokens: new AccessTokenSigner(config.accessTokenKey, clock),
      clock,
      passwords,
      refreshTokens: new RefreshTokenCodec(),
      store: identity,
      locationStops: locationPolicy,
    },
    { consent },
  );
  const devices = new DeviceTokenService(notificationRepository, pushTokens, () => clock.now());
  const accounts = new DeviceAwareAccountService(
    {
      clock,
      eligibility,
      passwords,
      pushTokens,
      store: identity,
      locationStops: locationPolicy,
    },
    { consent },
    devices,
  );
  const deletionEmail =
    options.deletionEmail ??
    (config.deletionEmail === undefined
      ? unavailableDeletionEmail()
      : new ResendDeletionEmailSender(config.deletionEmail.apiKey, {
          from: config.deletionEmail.from,
          ...(config.deletionEmail.replyTo === undefined
            ? {}
            : { replyTo: config.deletionEmail.replyTo }),
        }));
  const deletion = new DeletionService(
    {
      clock,
      email: deletionEmail,
      locationStops: locationPolicy,
      onDeliveryFailure: () => writeApiOperationalFailure('deletion-worker'),
      rateLimiter: new InMemoryPublicDeletionRateLimiter(),
      store: deletionRepository,
    },
    { publicBaseUrl: publicRuntime.publicBaseUrl },
  );
  const runtimeConfiguration = new RuntimeConfigurationService({
    apiBaseUrl: publicRuntime.apiBaseUrl,
    deletionUrl: `${publicRuntime.publicBaseUrl}/deletion`,
    environment: publicRuntime.environment,
    joinUrl: `${publicRuntime.publicBaseUrl}/join`,
    minimumSupportedAppVersion: publicRuntime.minimumSupportedAppVersion,
    privacyUrl: `${publicRuntime.publicBaseUrl}/privacy`,
    privacyVersion: config.policy.privacyVersion,
    publicBaseUrl: publicRuntime.publicBaseUrl,
    safetyUrl: `${publicRuntime.publicBaseUrl}/safety`,
    schemaVersion: 1,
    supportUrl: `${publicRuntime.publicBaseUrl}/support`,
    termsUrl: `${publicRuntime.publicBaseUrl}/terms`,
    termsVersion: config.policy.termsVersion,
  });
  const rounds = new RoundService(
    {
      clock,
      locationStops: locationPolicy,
      store: {
        createRoundInvite: (input) => identity.createRoundInvite(input),
        forfeitRound: (input) => identity.forfeitRound(input),
        getRoundRoster: (roundId, playerId) => identity.getRoundRoster(roundId, playerId),
        getRoundState: (roundId, playerId) => identity.getRoundState(roundId, playerId),
        joinRound: (input) => identity.joinRound(input),
        async listRounds(input) {
          const result = await identity.listRounds(input);
          return { page: result.page, rounds: [...result.rounds] };
        },
        startScheduledRound: (input) => identity.startScheduledRound(input),
      },
    },
    { consent },
  );
  const realtime = new GameRealtimeHub();
  const timerClient = {
    eval: (
      script: string,
      input: { readonly keys: readonly string[]; readonly arguments: readonly string[] },
    ) => runtimeRedis.eval(script, { keys: [...input.keys], arguments: [...input.arguments] }),
    zAdd: (key: string, entry: { readonly score: number; readonly value: string }) =>
      runtimeRedis.zAdd(key, entry),
  };
  const timers = new RedisGameTimerStore(timerClient);
  const game = new GameRuntimeService({
    clock,
    events: realtime,
    locationPolicy,
    store: gameRepository,
    timers,
  });

  const ingestion = new LocationIngestionService(transientLocations, clock);
  const locations = new AuthenticatedLocationIngestionService(
    ingestion,
    {
      deleteTransientLocation: (roundId, playerId) => locationPolicy.deleteRound(roundId, playerId),
      async isActiveParticipant(roundId, playerId) {
        return locationPolicy.mayTrack(roundId, playerId);
      },
      async maySimulate(serviceId, roundId) {
        return config.environment === 'development' && serviceId === `simulation:${roundId}`;
      },
    },
    clock,
  );
  const throttle = new RedisAlertThrottle({
    set: (key, value, setOptions) => locationRedis.set(key, value, setOptions),
  });
  const nearbyAlerts = new PrivacySafeNearbyAlertSink(realtime, notificationRepository);
  const proximity = new ProximityApplicationService(
    transientLocations,
    new TimeAlignedProximityVerifier(),
    safetyRepository,
    { claim: (scope) => throttle.claim(scope) },
    nearbyAlerts,
    clock,
  );
  const reports = new IncidentReportService(safetyRepository, clock);
  const access = new AdministratorAccess(
    { clock, store: adminRepository },
    config.administratorAccountIds,
  );
  const admin = new AdminService({
    access,
    clock,
    generalInviteBaseUrl: `${publicRuntime.publicBaseUrl}/join`,
    locationStops: locationPolicy,
    operations: roundOperations,
    store: adminRepository,
  });
  const elevation = new AdminElevationTokens(
    config.adminElevationTokenKey ?? derivedElevationKey(config.accessTokenKey),
    clock,
  );
  const passkeys = new PasskeyService(
    {
      access,
      clock,
      elevationTokens: elevation,
      store: passkeyRepository,
      webauthn: options.webauthn ?? new SimpleWebAuthnProvider(),
    },
    {
      expectedOrigin: new URL(publicRuntime.adminBaseUrl).origin,
      rpId: new URL(publicRuntime.adminBaseUrl).hostname,
      rpName: 'ZombIO operations',
    },
  );
  const simulation = new SimulationService({ access, clock, store: adminRepository });

  const worker = new GameTimerWorker({
    repository: gameRepository,
    timers,
    afterMutation: (mutation) => locationPolicy.afterMutation(mutation),
    onMutation: (mutation) => realtime.publish(mutation),
  });
  const notificationProvider =
    options.notificationProvider ??
    new ExpoDevelopmentNotificationProvider({
      ...(config.expoPushAccessToken === undefined
        ? {}
        : { accessToken: config.expoPushAccessToken }),
    });
  const notificationWorker = new NotificationWorker(
    notificationRepository,
    notificationProvider,
    pushTokens,
    () => clock.now(),
  );
  const deletionWorker = createDeletionWorker(deletionRepository, clock);
  const retentionWorker = createRetentionWorker(deletionRepository, clock);
  const restoreReplay = createRestoreReplayWorker(deletionWorker, retentionWorker);
  let workerTimer: NodeJS.Timeout | undefined;
  let notificationTimer: NodeJS.Timeout | undefined;
  let maintenance: MaintenanceSchedulerHandle | undefined;
  if (options.startWorkers !== false) {
    await new GameDeadlineRecovery(gameRepository, timers).reconcile(1_000);
    workerTimer = setInterval(() => {
      void worker.runOnce(clock.now(), 100).catch(() => {
        writeApiOperationalFailure('game-timer');
      });
    }, config.timerPollMs);
    workerTimer.unref();
    notificationTimer = setInterval(() => {
      void notificationWorker.runOnce().catch(() => {
        writeApiOperationalFailure('notification-worker');
      });
    }, 1_000);
    notificationTimer.unref();
    maintenance = startMaintenanceScheduler(
      { deletion: deletionWorker, retention: retentionWorker },
      (command) =>
        writeApiOperationalFailure(command === 'deletions' ? 'deletion-worker' : 'retention-worker'),
    );
  }

  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closePromise ??= (async () => {
      reconcileAfterReady = false;
      if (workerTimer !== undefined) clearInterval(workerTimer);
      if (notificationTimer !== undefined) clearInterval(notificationTimer);
      maintenance?.stop();
      try {
        await Promise.all([
          locationRedis.isOpen ? locationRedis.quit() : Promise.resolve(),
          runtimeRedis.isOpen ? runtimeRedis.quit() : Promise.resolve(),
        ]);
      } finally {
        await pool.end();
      }
    })();
    return closePromise;
  };

  return {
    accounts,
    admin,
    auth,
    clock,
    deletion,
    devices,
    elevation,
    game,
    locations,
    passkeys,
    proximity,
    realtime,
    reports,
    rounds,
    runtimeConfiguration,
    simulation,
    close,
    async createSafetyBlock(principal, blockedPlayerId, idempotencyKey) {
      const record = await safetyRepository.createSafetyBlock({
        blockedPlayerId,
        effectiveAt: clock.now(),
        reporterPlayerId: principal.playerId,
        requestId: idempotencyKey,
      });
      await locationPolicy.deletePlayer(principal.playerId);
      if (record.created) {
        const activeRounds = await pool.query<{ round_id: string }>(
          `SELECT participant.round_id
             FROM round_participants participant
             JOIN rounds round_record ON round_record.id = participant.round_id
        LEFT JOIN round_forfeits forfeit_record ON forfeit_record.participant_id = participant.id
            WHERE participant.player_id = $1
              AND round_record.status = 'active'
              AND forfeit_record.id IS NULL`,
          [principal.playerId],
        );
        for (const { round_id: roundId } of activeRounds.rows) {
          const mutation = await gameRepository.forfeitParticipant({
            commandId: `safety:block:${record.blockId}:${roundId}`,
            idempotencyKey: `safety-block-${record.blockId}`,
            now: record.effectiveAt,
            playerId: principal.playerId,
            reason: 'safety',
            roundId,
          });
          await locationPolicy.afterMutation(mutation);
          await realtime.publish(mutation).catch(() => undefined);
        }
      }
      return {
        blockId: record.blockId,
        blockedPlayerId,
        blockerPlayerId: principal.playerId,
        createdAt: record.effectiveAt.toISOString(),
      };
    },
    async health() {
      await Promise.all([pool.query('SELECT 1'), locationRedis.ping(), runtimeRedis.ping()]);
    },
    async listNearbyTargets(roundId, principal) {
      const attacker = await pool.query<{ id: string; player_id: string }>(
        `SELECT participant.id, participant.player_id
           FROM round_participants participant
           JOIN rounds round_record ON round_record.id = participant.round_id
      LEFT JOIN round_forfeits forfeit_record ON forfeit_record.participant_id = participant.id
          WHERE participant.round_id = $1
            AND participant.player_id = $2
            AND participant.state = 'zombie_active'
            AND round_record.status = 'active'
            AND forfeit_record.id IS NULL`,
        [roundId, principal.playerId],
      );
      const attackerParticipant = attacker.rows[0];
      if (attackerParticipant === undefined) return [];
      const targets = await pool.query<{ id: string; player_id: string }>(
        `SELECT participant.id, participant.player_id
           FROM round_participants participant
           JOIN players player_record ON player_record.id = participant.player_id
           JOIN accounts account_record ON account_record.id = player_record.account_id
      LEFT JOIN round_forfeits forfeit_record ON forfeit_record.participant_id = participant.id
          WHERE participant.round_id = $1
            AND participant.player_id <> $2
            AND participant.state = 'survivor'
            AND account_record.status = 'active'
            AND forfeit_record.id IS NULL
       ORDER BY participant.player_id`,
        [roundId, principal.playerId],
      );
      const issued: NearbyTarget[] = [];
      for (const target of targets.rows) {
        if (await safetyRepository.hasCoEnrollmentExclusion(principal.playerId, target.player_id)) {
          continue;
        }
        const capability = await proximity.issueCapability({
          attackerParticipantId: attackerParticipant.id,
          attackerPlayerId: attackerParticipant.player_id,
          roundId,
          targetParticipantId: target.id,
          targetPlayerId: target.player_id,
        });
        if (capability.proximityToken !== null) {
          issued.push({
            expiresAt: capability.expiresAt,
            proximityToken: capability.proximityToken,
          });
        }
      }
      return issued;
    },
    async locationPlatform(accountId) {
      const result = await pool.query<{ platform: 'ios' | 'android' }>(
        `SELECT platform
           FROM devices
          WHERE account_id = $1 AND revoked_at IS NULL
       ORDER BY last_seen_at DESC
          LIMIT 1`,
        [accountId],
      );
      return result.rows[0]?.platform ?? 'ios';
    },
    runDeletionBatch: () => deletionWorker.runOnce(),
    runRestoreReplay: () => restoreReplay.runAfterRestore(),
  };
}
