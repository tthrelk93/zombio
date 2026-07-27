import { createRequire } from 'node:module';

import { DeterministicGameEngine } from '@zombio/game-engine';
import {
  LocationIngestionService,
  RedisAlertThrottle,
  RedisTransientLocationStore,
  TimeAlignedProximityVerifier,
  type RedisLocationClient,
} from '@zombio/location';
import { ExpoDevelopmentNotificationProvider } from '@zombio/notifications';
import pg from 'pg';
import { createClient } from 'redis';

import {
  GameDeadlineRecovery,
  GameTimerWorker,
  RedisGameTimerStore,
  type GameTimerRepository,
} from '../jobs';
import { AccountService, type AccountStore } from '../modules/accounts';
import {
  AdultEligibilityProofService,
  type AdultEligibilityVerifier,
} from '../modules/accounts/eligibility';
import { AdministratorAccess, AdminService, type AdminStore } from '../modules/admin';
import {
  AccessTokenSigner,
  Argon2idPasswordHasher,
  AuthService,
  RefreshTokenCodec,
  type AuthStore,
  type Clock,
  type SessionPrincipal,
} from '../modules/auth';
import {
  GameRealtimeHub,
  GameRuntimeService,
  type GameRuntimeMutation,
  type GameRuntimeStore,
} from '../modules/game';
import {
  AuthenticatedLocationIngestionService,
  ProximityApplicationService,
  type ProximityEvidencePort,
} from '../modules/location';
import {
  AesGcmPushTokenProtector,
  NotificationWorker,
  type NotificationWorkerRepository,
} from '../modules/notifications';
import {
  RoundService,
  type RoundListView,
  type RoundStore,
  type RoundSummaryView,
} from '../modules/rounds';
import { IncidentReportService, type ProximitySafetyRepositoryPort } from '../modules/safety';
import { SimulationService, type SimulationStore } from '../modules/simulation';
import type { ApiCompositionConfig } from './config';

const { Pool } = pg;
const requireFromDatabase = createRequire(
  new URL('../../../../packages/database/package.json', import.meta.url),
);

interface KyselyRuntimeModule {
  readonly Kysely: new (options: { readonly dialect: unknown }) => unknown;
  readonly PostgresDialect: new (options: { readonly pool: pg.Pool }) => unknown;
}

interface IdentityRepository extends AccountStore, AuthStore, Omit<RoundStore, 'listRounds'> {
  listRounds(input: Parameters<RoundStore['listRounds']>[0]): Promise<{
    readonly page: RoundListView['page'];
    readonly rounds: readonly RoundSummaryView[];
  }>;
}

interface GameRepository extends GameRuntimeStore, GameTimerRepository {
  forfeitParticipant(input: {
    readonly commandId: string;
    readonly idempotencyKey: string;
    readonly now: Date;
    readonly playerId: string;
    readonly reason: 'connectivity' | 'player_request' | 'safety';
    readonly roundId: string;
  }): Promise<GameRuntimeMutation>;
}

type AdminRepository = AdminStore & SimulationStore;
type SafetyRepository = ProximityEvidencePort & ProximitySafetyRepositoryPort;

interface DatabaseRepositoryModules {
  readonly admin: {
    createPostgresAdminSimulationRepository(
      pool: pg.Pool,
      runtime: GameRepository,
      environment: 'development' | 'production',
    ): AdminRepository;
  };
  readonly game: {
    createPostgresGameRuntimeRepository(
      pool: pg.Pool,
      engine: DeterministicGameEngine,
    ): GameRepository;
  };
  readonly identity: {
    IdentityRoundsRepository: new (database: unknown) => IdentityRepository;
  };
  readonly migrate: { migrate(databaseUrl: string): Promise<unknown> };
  readonly notifications: {
    PostgresNotificationRepository: new (database: unknown) => NotificationWorkerRepository;
  };
  readonly safety: {
    ProximitySafetyRepository: new (database: unknown) => SafetyRepository;
  };
}

function createDatabase(pool: pg.Pool): unknown {
  const { Kysely, PostgresDialect } = requireFromDatabase('kysely') as KyselyRuntimeModule;
  return new Kysely({ dialect: new PostgresDialect({ pool }) });
}

async function loadDatabaseRepositoryModules(): Promise<DatabaseRepositoryModules> {
  const moduleUrl = (name: string) =>
    new URL(`../../../../packages/database/src/${name}.ts`, import.meta.url).href;
  const [admin, game, identity, migrateModule, notifications, safety] = await Promise.all([
    import(moduleUrl('repositories/admin-simulation')),
    import(moduleUrl('repositories/game-runtime')),
    import(moduleUrl('repositories/identity-rounds')),
    import(moduleUrl('migrate')),
    import(moduleUrl('repositories/notifications')),
    import(moduleUrl('repositories/proximity-safety')),
  ]);
  return {
    admin: admin as DatabaseRepositoryModules['admin'],
    game: game as DatabaseRepositoryModules['game'],
    identity: identity as DatabaseRepositoryModules['identity'],
    migrate: migrateModule as DatabaseRepositoryModules['migrate'],
    notifications: notifications as DatabaseRepositoryModules['notifications'],
    safety: safety as DatabaseRepositoryModules['safety'],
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
  readonly game: GameRuntimeService;
  readonly locations: AuthenticatedLocationIngestionService;
  readonly proximity: ProximityApplicationService;
  readonly realtime: GameRealtimeHub;
  readonly reports: IncidentReportService;
  readonly rounds: RoundService;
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
}

export interface CreateApiCompositionOptions {
  readonly clock?: Clock;
  readonly runMigrations?: boolean;
  readonly startWorkers?: boolean;
}

export async function createApiComposition(
  config: ApiCompositionConfig,
  options: CreateApiCompositionOptions = {},
): Promise<ApiComposition> {
  const repositories = await loadDatabaseRepositoryModules();
  if (options.runMigrations !== false) await repositories.migrate.migrate(config.databaseUrl);

  const clock = options.clock ?? { now: () => new Date() };
  const pool = new Pool({ connectionString: config.databaseUrl, max: 12 });
  const database = createDatabase(pool);
  const redis = createClient({ url: config.redisUrl });
  await redis.connect();

  const identity = new repositories.identity.IdentityRoundsRepository(database);
  const gameRepository = repositories.game.createPostgresGameRuntimeRepository(
    pool,
    new DeterministicGameEngine(),
  );
  const adminRepository = repositories.admin.createPostgresAdminSimulationRepository(
    pool,
    gameRepository,
    config.environment,
  );
  const safetyRepository = new repositories.safety.ProximitySafetyRepository(database);
  const notificationRepository = new repositories.notifications.PostgresNotificationRepository(
    database,
  );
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
  const auth = new AuthService(
    {
      accessTokens: new AccessTokenSigner(config.accessTokenKey, clock),
      clock,
      passwords,
      refreshTokens: new RefreshTokenCodec(),
      store: identity,
    },
    { consent },
  );
  const accounts = new AccountService(
    {
      clock,
      eligibility,
      passwords,
      pushTokens,
      store: identity,
    },
    { consent },
  );
  const rounds = new RoundService(
    {
      clock,
      store: {
        createRoundInvite: (input) => identity.createRoundInvite(input),
        forfeitRound: (input) => identity.forfeitRound(input),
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
    ) => redis.eval(script, { keys: [...input.keys], arguments: [...input.arguments] }),
    zAdd: (key: string, entry: { readonly score: number; readonly value: string }) =>
      redis.zAdd(key, entry),
  };
  const timers = new RedisGameTimerStore(timerClient);
  const game = new GameRuntimeService({ clock, events: realtime, store: gameRepository, timers });

  const locationClient: RedisLocationClient = {
    del: (keys) => redis.del(typeof keys === 'string' ? keys : [...keys]),
    get: (key) => redis.get(key),
    scanIterator: (scanOptions) => redis.scanIterator(scanOptions),
    set: (key, value, setOptions) => redis.set(key, value, setOptions),
  };
  const transientLocations = new RedisTransientLocationStore(locationClient);
  const ingestion = new LocationIngestionService(transientLocations, clock);
  const locations = new AuthenticatedLocationIngestionService(
    ingestion,
    {
      async isActiveParticipant(roundId, playerId) {
        const result = await pool.query(
          `SELECT participant.id
             FROM round_participants participant
             JOIN rounds round_record ON round_record.id = participant.round_id
        LEFT JOIN round_forfeits forfeit_record ON forfeit_record.participant_id = participant.id
            WHERE participant.round_id = $1
              AND participant.player_id = $2
              AND round_record.status = 'active'
              AND forfeit_record.id IS NULL`,
          [roundId, playerId],
        );
        return result.rowCount === 1;
      },
      async maySimulate(serviceId, roundId) {
        return config.environment === 'development' && serviceId === `simulation:${roundId}`;
      },
    },
    clock,
  );
  const throttle = new RedisAlertThrottle({
    set: (key, value, setOptions) => redis.set(key, value, setOptions),
  });
  const proximity = new ProximityApplicationService(
    transientLocations,
    new TimeAlignedProximityVerifier(),
    safetyRepository,
    { claim: (scope) => throttle.claim(scope) },
    { emit: async () => undefined },
    clock,
  );
  const reports = new IncidentReportService(safetyRepository, clock);
  const access = new AdministratorAccess(
    { clock, store: adminRepository },
    config.administratorAccountIds,
  );
  const admin = new AdminService({ access, clock, store: adminRepository });
  const simulation = new SimulationService({ access, clock, store: adminRepository });

  const worker = new GameTimerWorker({
    repository: gameRepository,
    timers,
    onMutation: (mutation) => realtime.publish(mutation),
  });
  const notificationWorker = new NotificationWorker(
    notificationRepository,
    new ExpoDevelopmentNotificationProvider({
      ...(config.expoPushAccessToken === undefined
        ? {}
        : { accessToken: config.expoPushAccessToken }),
    }),
    pushTokens,
    () => clock.now(),
  );
  let workerTimer: NodeJS.Timeout | undefined;
  let notificationTimer: NodeJS.Timeout | undefined;
  if (options.startWorkers !== false) {
    await new GameDeadlineRecovery(gameRepository, timers).reconcile(1_000);
    workerTimer = setInterval(() => {
      void worker.runOnce(clock.now(), 100).catch((error: unknown) => {
        process.stderr.write(`Game timer worker failed: ${String(error)}\n`);
      });
    }, config.timerPollMs);
    workerTimer.unref();
    notificationTimer = setInterval(() => {
      void notificationWorker.runOnce().catch((error: unknown) => {
        process.stderr.write(`Notification worker failed: ${String(error)}\n`);
      });
    }, 1_000);
    notificationTimer.unref();
  }

  return {
    accounts,
    admin,
    auth,
    clock,
    game,
    locations,
    proximity,
    realtime,
    reports,
    rounds,
    simulation,
    async close() {
      if (workerTimer !== undefined) clearInterval(workerTimer);
      if (notificationTimer !== undefined) clearInterval(notificationTimer);
      if (redis.isOpen) await redis.quit();
      await pool.end();
    },
    async createSafetyBlock(principal, blockedPlayerId, idempotencyKey) {
      const record = await safetyRepository.createSafetyBlock({
        blockedPlayerId,
        effectiveAt: clock.now(),
        reporterPlayerId: principal.playerId,
        requestId: idempotencyKey,
      });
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
          await realtime.publish(mutation);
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
      await Promise.all([pool.query('SELECT 1'), redis.ping()]);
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
  };
}
