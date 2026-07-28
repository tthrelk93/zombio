import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';

import {
  GAME_RULES,
  RETENTION,
  type ClientWebSocketMessage,
  type ServerWebSocketMessage,
} from '@zombio/contracts';
import {
  startRealServiceEnvironment,
  type RealServiceEnvironment,
} from '@zombio/test-support/real-services';
import WebSocket, { type RawData } from 'ws';

import { RuleOracle } from './gameplay';
import { containsCoordinateFields, InvariantCollector } from './invariants';
import { MetricsRecorder } from './metrics';
import type {
  InvariantReport,
  LatencySummary,
  ScenarioName,
  ScenarioReport,
  SimulationConfig,
} from './types';

interface PlayerSession {
  readonly accountId: string;
  accessToken: string;
  readonly deviceId: string;
  readonly playerId: string;
  refreshToken: string;
  readonly sourceAddress: string;
}

interface JsonResponse {
  readonly [key: string]: unknown;
}

interface QueryResult<Row> {
  readonly rowCount: number | null;
  readonly rows: Row[];
}

interface PostgresPool {
  end(): Promise<void>;
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<Row>>;
}

interface RedisClient {
  connect(): Promise<void>;
  get(key: string): Promise<string | null>;
  pExpire(key: string, milliseconds: number): Promise<boolean>;
  pTTL(key: string): Promise<number>;
  quit(): Promise<void>;
  scanIterator(options: {
    readonly MATCH: string;
    readonly COUNT: number;
  }): AsyncIterable<string | readonly string[]>;
}

interface ServiceApplication {
  close(): Promise<void>;
  listen(options: { readonly host: string; readonly port: number }): Promise<string>;
}

interface ApiApplicationModule {
  buildApi(options: {
    readonly compositionConfig: {
      readonly accessTokenKey: Uint8Array;
      readonly administratorAccountIds: readonly string[];
      readonly databaseUrl: string;
      readonly eligibilityTokenKey: Uint8Array;
      readonly environment: 'development';
      readonly host: string;
      readonly policy: {
        readonly adultEligibilityVersion: string;
        readonly privacyVersion: string;
        readonly termsVersion: string;
      };
      readonly port: number;
      readonly pushTokenKey: Uint8Array;
      readonly redisUrl: string;
      readonly timerPollMs: number;
    };
    readonly compositionOptions: {
      readonly clock: { now(): Date };
      readonly startWorkers: boolean;
    };
    readonly fastify: { readonly logger: false; readonly trustProxy: true };
  }): Promise<ServiceApplication>;
}

interface PostgresModule {
  readonly default: {
    readonly Pool: new (options: {
      readonly connectionString: string;
      readonly max: number;
    }) => PostgresPool;
  };
}

interface RedisModule {
  createClient(options: { readonly url: string }): RedisClient;
}

export interface ServiceLoadReport {
  readonly schemaVersion: 1;
  readonly status: 'passed' | 'failed';
  readonly configuration: SimulationConfig;
  readonly measuredEnvironment: {
    readonly implementation: 'fastify-postgresql-redis';
    readonly isolation: 'testcontainers';
    readonly latencyClock: 'monotonic-wall';
    readonly serviceClock: 'controlled';
    readonly nodeVersion: string;
    readonly platform: NodeJS.Platform;
    readonly architecture: string;
  };
  readonly totals: {
    readonly operations: number;
    readonly errors: number;
    readonly ruleViolations: number;
    readonly coordinateRetentionViolations: number;
    readonly observedDurationMs: number;
    readonly throughputOperationsPerSecond: number;
    readonly latencyMs: LatencySummary;
    readonly p95BudgetMs: number;
    readonly p95BudgetPassed: boolean;
  };
  readonly scenarios: Readonly<Record<ScenarioName, ScenarioReport>>;
  readonly location: {
    readonly batches: number;
    readonly samples: number;
    readonly intervalSeconds: 10;
    readonly samplesPerBatch: 3;
    readonly websocketCommands: number;
  };
  readonly gameplay: {
    readonly infectionAttempts: number;
    readonly reversed: number;
    readonly confirmed: number;
    readonly timerBoundaryTransitions: number;
  };
  readonly websocket: {
    readonly snapshots: number;
    readonly disconnects: number;
    readonly reconnects: number;
  };
  readonly notifications: {
    readonly enqueued: number;
    readonly coordinatePayloadViolations: number;
  };
  readonly retention: {
    readonly rawLocationTtlMs: number;
    readonly transientEntriesObserved: number;
    readonly transientEntriesAfterExpiryProbe: number;
    readonly maximumObservedTtlMs: number;
    readonly durableCoordinateFieldCount: number;
  };
  readonly oracle: {
    readonly implementation: 'deterministic-independent';
    readonly generatedLatencyExcluded: true;
    readonly ruleChecks: number;
    readonly ruleViolations: number;
    readonly coordinateRetentionViolations: number;
  };
  readonly invariants: InvariantReport;
}

class ObservedSocket {
  private readonly messages: ServerWebSocketMessage[] = [];
  private readonly waiters: Array<{
    readonly matches: (message: ServerWebSocketMessage) => boolean;
    readonly resolve: (message: ServerWebSocketMessage) => void;
  }> = [];

  private constructor(private readonly socket: WebSocket) {
    socket.on('message', (raw: RawData) => {
      const message = JSON.parse(raw.toString()) as ServerWebSocketMessage;
      const waiterIndex = this.waiters.findIndex(({ matches }) => matches(message));
      if (waiterIndex === -1) {
        this.messages.push(message);
        return;
      }
      const waiter = this.waiters.splice(waiterIndex, 1)[0];
      waiter?.resolve(message);
    });
  }

  static async connect(url: string, player: PlayerSession): Promise<ObservedSocket> {
    const socket = new WebSocket(url, {
      headers: {
        authorization: `Bearer ${player.accessToken}`,
        'x-forwarded-for': player.sourceAddress,
      },
    });
    const observed = new ObservedSocket(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    await observed.waitFor(({ type }) => type === 'connection.ready');
    return observed;
  }

  send(message: ClientWebSocketMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      this.socket.once('close', resolve);
      this.socket.close(1000, 'load driver disconnect');
    });
  }

  async waitFor(
    matches: (message: ServerWebSocketMessage) => boolean,
    timeoutMs = 5_000,
  ): Promise<ServerWebSocketMessage> {
    const existingIndex = this.messages.findIndex(matches);
    if (existingIndex !== -1) {
      return this.messages.splice(existingIndex, 1)[0] as ServerWebSocketMessage;
    }
    return await Promise.race([
      new Promise<ServerWebSocketMessage>((resolve) => this.waiters.push({ matches, resolve })),
      delay(timeoutMs).then(() => {
        throw new Error(`Timed out after ${timeoutMs}ms waiting for a WebSocket message`);
      }),
    ]);
  }
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function decodePlayerId(accessToken: string): string {
  const payload = accessToken.split('.')[1];
  if (payload === undefined) throw new Error('Access token did not contain a JWT payload');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
    readonly player_id?: unknown;
  };
  if (typeof claims.player_id !== 'string')
    throw new Error('Access token did not identify a player');
  return claims.player_id;
}

async function mapConcurrent<T>(
  count: number,
  concurrency: number,
  action: (index: number) => Promise<T>,
): Promise<T[]> {
  const results = new Array<T>(count);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(count, concurrency) }, async () => {
      while (nextIndex < count) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await action(index);
      }
    }),
  );
  return results;
}

async function loadRuntimeModules(): Promise<{
  readonly api: ApiApplicationModule;
  readonly postgres: PostgresModule;
  readonly redis: RedisModule;
}> {
  const [api, postgres, redis] = await Promise.all([
    import(
      new URL('../../../apps/api/src/app.ts', import.meta.url).href
    ) as Promise<ApiApplicationModule>,
    import(
      new URL('../../../apps/api/node_modules/pg/lib/index.js', import.meta.url).href
    ) as Promise<PostgresModule>,
    import(
      new URL('../../../apps/api/node_modules/redis/dist/index.js', import.meta.url).href
    ) as Promise<RedisModule>,
  ]);
  return { api, postgres, redis };
}

async function scanLocationKeys(redis: RedisClient): Promise<string[]> {
  const keys: string[] = [];
  for await (const result of redis.scanIterator({ MATCH: 'zombio:location:v1:*', COUNT: 500 })) {
    if (typeof result === 'string') keys.push(result);
    else keys.push(...result);
  }
  return keys;
}

function locationFor(index: number): {
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
} {
  if (index < 3) {
    return { latitudeDegrees: 37.7749 + index * 0.00001, longitudeDegrees: -122.4194 };
  }
  const offset = index - 3;
  return {
    latitudeDegrees: 10 + Math.floor(offset / 100) * 0.01,
    longitudeDegrees: -100 + (offset % 100) * 0.01,
  };
}

function websocketUrl(baseUrl: string): string {
  const url = new URL('/api/v1/ws', baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
}

function formatErrorBody(body: unknown): string {
  const encoded = JSON.stringify(body);
  return encoded.length > 500 ? `${encoded.slice(0, 497)}...` : encoded;
}

export async function runServiceLoad(configuration: SimulationConfig): Promise<ServiceLoadReport> {
  if (configuration.activePlayers < 3) {
    throw new Error('The real-service profile requires at least three active players');
  }

  let services: RealServiceEnvironment | undefined;
  let application: ServiceApplication | undefined;
  let pool: PostgresPool | undefined;
  let redis: RedisClient | undefined;
  let activeSocket: ObservedSocket | undefined;
  const metrics = new MetricsRecorder();
  const invariants = new InvariantCollector();
  let serviceNowMs = Date.now();

  try {
    services = await startRealServiceEnvironment();
    const runtime = await loadRuntimeModules();
    pool = new runtime.postgres.default.Pool({ connectionString: services.databaseUrl, max: 8 });
    redis = runtime.redis.createClient({ url: services.redisUrl });
    await redis.connect();
    const postgresPool = pool;
    const redisClient = redis;
    application = await runtime.api.buildApi({
      compositionConfig: {
        accessTokenKey: new Uint8Array(32).fill(11),
        administratorAccountIds: [],
        databaseUrl: services.databaseUrl,
        eligibilityTokenKey: new Uint8Array(32).fill(12),
        environment: 'development',
        host: '127.0.0.1',
        policy: {
          adultEligibilityVersion: 'adult-v1',
          privacyVersion: '2026-01',
          termsVersion: '2026-01',
        },
        port: 0,
        pushTokenKey: new Uint8Array(32).fill(13),
        redisUrl: services.redisUrl,
        timerPollMs: 50,
      },
      compositionOptions: { clock: { now: () => new Date(serviceNowMs) }, startWorkers: true },
      fastify: { logger: false, trustProxy: true },
    });
    const baseUrl = await application.listen({ host: '127.0.0.1', port: 0 });
    const observedStart = performance.now();

    const requestJson = async <T extends JsonResponse>(input: {
      readonly scenario: ScenarioName;
      readonly method: string;
      readonly path: string;
      readonly sourceAddress: string;
      readonly accessToken?: string;
      readonly body?: unknown;
      readonly expectedStatus?: number;
    }): Promise<T> => {
      const startedAt = performance.now();
      let response: Response;
      try {
        response = await fetch(new URL(input.path, baseUrl), {
          method: input.method,
          headers: {
            ...(input.accessToken === undefined
              ? {}
              : { authorization: `Bearer ${input.accessToken}` }),
            ...(input.body === undefined ? {} : { 'content-type': 'application/json' }),
            'x-forwarded-for': input.sourceAddress,
          },
          ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        });
      } catch (error) {
        metrics.record(input.scenario, performance.now() - startedAt, true);
        throw error;
      }
      const latencyMs = performance.now() - startedAt;
      const body = (await response.json()) as T;
      const expectedStatus = input.expectedStatus ?? 200;
      const failed = response.status !== expectedStatus;
      metrics.record(input.scenario, latencyMs, failed);
      if (failed) {
        throw new Error(
          `${input.method} ${input.path} returned ${response.status}; expected ${expectedStatus}: ${formatErrorBody(body)}`,
        );
      }
      return body;
    };

    await requestJson({
      method: 'GET',
      path: '/health',
      scenario: 'enrollment',
      sourceAddress: '2001:db8::ffff',
    });

    const enrollmentConcurrency = configuration.profile === 'smoke' ? 8 : 24;
    const players = await mapConcurrent(
      configuration.enrolledPlayers,
      enrollmentConcurrency,
      async (index): Promise<PlayerSession> => {
        const sourceAddress = `2001:db8::${(index + 1).toString(16)}`;
        const deviceId = randomUUID();
        const proof = await requestJson<{ readonly adultEligibilityToken: string }>({
          body: { dateOfBirth: '1990-01-01' },
          method: 'POST',
          path: '/api/v1/adult-eligibility-proofs',
          scenario: 'enrollment',
          sourceAddress,
        });
        const account = await requestJson<{ readonly id: string }>({
          body: {
            adultEligibilityToken: proof.adultEligibilityToken,
            consent: {
              locationProcessingAcceptedAt: new Date(serviceNowMs).toISOString(),
              privacyVersion: '2026-01',
              termsVersion: '2026-01',
            },
            displayName: `Load Player ${index + 1}`,
            email: `load-${configuration.seed}-${index + 1}@example.test`,
            password: 'load-service-password-v1',
          },
          expectedStatus: 201,
          method: 'POST',
          path: '/api/v1/accounts',
          scenario: 'enrollment',
          sourceAddress,
        });
        const session = await requestJson<{
          readonly accessToken: string;
          readonly refreshToken: string;
        }>({
          body: {
            deviceId,
            email: `load-${configuration.seed}-${index + 1}@example.test`,
            password: 'load-service-password-v1',
          },
          method: 'POST',
          path: '/api/v1/sessions',
          scenario: 'enrollment',
          sourceAddress,
        });
        await requestJson({
          accessToken: session.accessToken,
          body: {
            appVersion: '0.1.0-load',
            deviceId,
            locale: 'en-US',
            platform: index % 2 === 0 ? 'ios' : 'android',
            pushToken: `invalid-load-token-${deviceId}`,
            timeZone: 'UTC',
          },
          method: 'PUT',
          path: `/api/v1/devices/${deviceId}`,
          scenario: 'enrollment',
          sourceAddress,
        });
        return {
          accountId: account.id,
          accessToken: session.accessToken,
          deviceId,
          playerId: decodePlayerId(session.accessToken),
          refreshToken: session.refreshToken,
          sourceAddress,
        };
      },
    );

    const activePlayers = players.slice(0, configuration.activePlayers);
    const roundId = randomUUID();
    await postgresPool.query(
      `INSERT INTO rounds (id, name, status, starts_at, event_revision)
       VALUES ($1, $2, 'active', $3, 1)`,
      [roundId, `Load ${configuration.profile}`, new Date(serviceNowMs)],
    );
    const participantValues: unknown[] = [];
    const participantRows: string[] = [];
    for (const [index, player] of activePlayers.entries()) {
      const offset = participantValues.length;
      participantValues.push(
        roundId,
        player.playerId,
        index === 0 ? 'zombie_active' : 'survivor',
        new Date(serviceNowMs),
        index === 0 ? new Date(serviceNowMs) : null,
      );
      participantRows.push(
        `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5})`,
      );
    }
    const insertedParticipants = await postgresPool.query<{
      readonly id: string;
      readonly player_id: string;
    }>(
      `INSERT INTO round_participants (round_id, player_id, state, joined_at, infected_at)
       VALUES ${participantRows.join(', ')}
       RETURNING id, player_id`,
      participantValues,
    );
    const initialZombieParticipant = insertedParticipants.rows.find(
      ({ player_id: playerId }) => playerId === (activePlayers[0] as PlayerSession).playerId,
    );
    if (initialZombieParticipant === undefined) {
      throw new Error('The seeded round did not return its initial zombie participant');
    }
    const roundStartedEvent = {
      algorithm: 'mulberry32-stable-player-v1',
      commandId: 'load-round-start-0001',
      initialZombieParticipantId: initialZombieParticipant.id,
      occurredAt: serviceNowMs,
      revision: 1,
      roundId,
      seed: configuration.seed >>> 0,
      type: 'round.started',
    };
    await postgresPool.query(
      `INSERT INTO round_events
         (id, round_id, revision, event_type, occurred_at, payload, request_id)
       VALUES ($1, $2, 1, 'round.started', $3, $4, $5)`,
      [
        randomUUID(),
        roundId,
        new Date(serviceNowMs),
        roundStartedEvent,
        roundStartedEvent.commandId,
      ],
    );

    const socketStartedAt = performance.now();
    activeSocket = await ObservedSocket.connect(
      websocketUrl(baseUrl),
      activePlayers[0] as PlayerSession,
    );
    activeSocket.send({
      afterRevision: null,
      requestId: 'load-snapshot-initial',
      roundId,
      type: 'round.subscribe',
      version: 1,
    });
    const initialSnapshot = await activeSocket.waitFor(({ type }) => type === 'round.snapshot');
    metrics.record('gameplay', performance.now() - socketStartedAt);
    invariants.check(
      initialSnapshot.type === 'round.snapshot' &&
        initialSnapshot.state.self?.state === 'zombie_active',
      'service-rule-initial-zombie',
      'The seeded attacker must be the active zombie in the REST/WS service state',
    );

    const tickCount = Math.floor(
      configuration.durationSeconds / configuration.locationBatchIntervalSeconds,
    );
    const locationConcurrency = configuration.profile === 'smoke' ? 24 : 64;
    let websocketLocationCommands = 0;
    for (let tick = 1; tick <= tickCount; tick += 1) {
      serviceNowMs += configuration.locationBatchIntervalSeconds * 1_000;
      if (tick % 80 === 0) {
        await mapConcurrent(activePlayers.length, locationConcurrency, async (index) => {
          const player = activePlayers[index] as PlayerSession;
          const session = await requestJson<{
            readonly accessToken: string;
            readonly refreshToken: string;
          }>({
            body: { refreshToken: player.refreshToken },
            method: 'POST',
            path: '/api/v1/sessions/refresh',
            scenario: 'reconnect',
            sourceAddress: player.sourceAddress,
          });
          player.accessToken = session.accessToken;
          player.refreshToken = session.refreshToken;
        });
      }
      await mapConcurrent(activePlayers.length, locationConcurrency, async (index) => {
        const player = activePlayers[index] as PlayerSession;
        const coordinates = locationFor(index);
        for (
          let sampleIndex = 0;
          sampleIndex < configuration.locationSamplesPerBatch;
          sampleIndex += 1
        ) {
          const sequence = (tick - 1) * configuration.locationSamplesPerBatch + sampleIndex + 1;
          const sample = {
            capturedAt: new Date(
              serviceNowMs - (configuration.locationSamplesPerBatch - sampleIndex - 1) * 1_000,
            ).toISOString(),
            horizontalAccuracyMeters: 5,
            isBackground: false,
            ...coordinates,
            sequence,
            speedMetersPerSecond: 0,
          };
          if (
            tick === tickCount &&
            index === 0 &&
            sampleIndex === configuration.locationSamplesPerBatch - 1
          ) {
            const startedAt = performance.now();
            activeSocket?.send({
              requestId: 'load-location-websocket',
              roundId,
              sample,
              type: 'location.sample',
              version: 1,
            });
            const key = `zombio:location:v1:${encodeURIComponent(roundId)}:${encodeURIComponent(player.playerId)}`;
            for (let attempt = 0; attempt < 100; attempt += 1) {
              const stored = await redisClient.get(key);
              if (stored !== null && stored.includes(`"sequence":${sequence}`)) break;
              await delay(10);
            }
            const stored = await redisClient.get(key);
            const accepted = stored !== null && stored.includes(`"sequence":${sequence}`);
            metrics.record('location', performance.now() - startedAt, !accepted);
            if (!accepted) throw new Error('WebSocket location command was not observed in Redis');
            websocketLocationCommands += 1;
            continue;
          }
          await requestJson({
            accessToken: player.accessToken,
            body: sample,
            method: 'POST',
            path: `/api/v1/rounds/${roundId}/location-samples`,
            scenario: 'location',
            sourceAddress: `2001:db8:${tick.toString(16)}:${index.toString(16)}::${(
              sampleIndex + 1
            ).toString(16)}`,
          });
        }
      });
    }

    const nearby = await requestJson<{
      readonly targets: readonly { readonly proximityToken: string }[];
    }>({
      accessToken: (activePlayers[0] as PlayerSession).accessToken,
      method: 'GET',
      path: `/api/v1/rounds/${roundId}/nearby-targets`,
      scenario: 'gameplay',
      sourceAddress: (activePlayers[0] as PlayerSession).sourceAddress,
    });
    invariants.check(
      nearby.targets.length === 2,
      'service-rule-nearby-targets',
      'The isolated attacker must see exactly the two nearby load targets',
    );

    const nearbyPlayers = (activePlayers.slice(1, 3) as PlayerSession[]).sort((left, right) =>
      left.playerId < right.playerId ? -1 : left.playerId > right.playerId ? 1 : 0,
    );
    const tokenForPlayer = (playerId: string): string => {
      const index = nearbyPlayers.findIndex((player) => player.playerId === playerId);
      const target = nearby.targets[index];
      if (target === undefined)
        throw new Error(`No proximity token was issued for player ${playerId}`);
      return target.proximityToken;
    };

    const firstTarget = activePlayers[1] as PlayerSession;
    const firstOracle = new RuleOracle();
    const firstAttempt = await requestJson<{
      readonly attemptedAt: string;
      readonly id: string;
      readonly reversalDeadline: string;
      readonly status: string;
    }>({
      accessToken: (activePlayers[0] as PlayerSession).accessToken,
      body: {
        idempotencyKey: 'load-infection-reversed-0001',
        proximityToken: tokenForPlayer(firstTarget.playerId),
      },
      method: 'POST',
      path: `/api/v1/rounds/${roundId}/infection-attempts`,
      scenario: 'gameplay',
      sourceAddress: (activePlayers[0] as PlayerSession).sourceAddress,
    });
    const firstAttemptedAt = Date.parse(firstAttempt.attemptedAt);
    invariants.check(
      firstOracle.startInfection(firstAttemptedAt),
      'service-rule-oracle-first-start',
      'The independent oracle must accept the first service infection',
    );
    invariants.check(
      Date.parse(firstAttempt.reversalDeadline) === firstAttemptedAt + GAME_RULES.reversalWindowMs,
      'service-rule-reversal-deadline',
      'The service reversal deadline must match the independent rule oracle',
    );
    const firstReversed = await requestJson<{
      readonly reversedAt: string;
      readonly status: string;
    }>({
      accessToken: firstTarget.accessToken,
      body: { idempotencyKey: 'load-reversal-0001' },
      method: 'POST',
      path: `/api/v1/infection-attempts/${firstAttempt.id}/reversal`,
      scenario: 'gameplay',
      sourceAddress: firstTarget.sourceAddress,
    });
    invariants.check(
      firstReversed.status === 'reversed' &&
        firstOracle.reverse(Date.parse(firstReversed.reversedAt)),
      'service-rule-reversal',
      'The service and independent oracle must both accept the reversal',
    );
    const reversedEventStartedAt = performance.now();
    await activeSocket.waitFor(
      (message) =>
        message.type === 'infection.reversed' && message.infectionAttemptId === firstAttempt.id,
    );
    metrics.record('gameplay', performance.now() - reversedEventStartedAt);

    serviceNowMs += 10_000;
    const secondTarget = activePlayers[2] as PlayerSession;
    const secondOracle = new RuleOracle();
    const secondAttempt = await requestJson<{
      readonly attemptedAt: string;
      readonly id: string;
      readonly reversalDeadline: string;
      readonly status: string;
    }>({
      accessToken: (activePlayers[0] as PlayerSession).accessToken,
      body: {
        idempotencyKey: 'load-infection-confirmed-0001',
        proximityToken: tokenForPlayer(secondTarget.playerId),
      },
      method: 'POST',
      path: `/api/v1/rounds/${roundId}/infection-attempts`,
      scenario: 'gameplay',
      sourceAddress: (activePlayers[0] as PlayerSession).sourceAddress,
    });
    const secondAttemptedAt = Date.parse(secondAttempt.attemptedAt);
    invariants.check(
      secondOracle.startInfection(secondAttemptedAt),
      'service-rule-oracle-second-start',
      'The independent oracle must accept the timer-confirmed service infection',
    );

    const notificationStartedAt = performance.now();
    let notifications:
      QueryResult<{ readonly notification_type: string; readonly payload: unknown }> | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      notifications = await postgresPool.query<{
        readonly notification_type: string;
        readonly payload: unknown;
      }>(
        `SELECT notification_type, payload
           FROM notification_outbox
          ORDER BY created_at`,
      );
      if (notifications.rows.length > 0) break;
      await delay(10);
    }
    const notificationError = notifications === undefined || notifications.rows.length === 0;
    metrics.record('notification', performance.now() - notificationStartedAt, notificationError);
    if (notifications === undefined || notifications.rows.length === 0) {
      throw new Error('No real notification outbox activity was observed');
    }
    const observedNotifications = notifications;
    const notificationCoordinateViolations = observedNotifications.rows.filter(({ payload }) =>
      containsCoordinateFields(payload),
    ).length;
    invariants.check(
      notificationCoordinateViolations === 0,
      'service-retention-notification-payload',
      'Durable notification payloads must not contain coordinates',
    );

    const timerStartedAt = performance.now();
    serviceNowMs = Date.parse(secondAttempt.reversalDeadline) + 1;
    secondOracle.advanceTo(serviceNowMs);
    await activeSocket.waitFor(
      (message) =>
        message.type === 'infection.confirmed' && message.infectionAttemptId === secondAttempt.id,
      10_000,
    );
    metrics.record('timer', performance.now() - timerStartedAt);
    const confirmed = await postgresPool.query<{ readonly status: string }>(
      'SELECT status FROM infection_attempts WHERE id = $1',
      [secondAttempt.id],
    );
    invariants.check(
      secondOracle.state === 'zombie_incubating' && confirmed.rows[0]?.status === 'confirmed',
      'service-rule-timer-confirmation',
      'The real timer worker and independent oracle must confirm the infection after the deadline',
    );

    const initialRevision =
      initialSnapshot.type === 'round.snapshot' ? initialSnapshot.state.revision : null;
    await activeSocket.close();
    activeSocket = undefined;
    const reconnectStartedAt = performance.now();
    activeSocket = await ObservedSocket.connect(
      websocketUrl(baseUrl),
      activePlayers[0] as PlayerSession,
    );
    activeSocket.send({
      afterRevision: initialRevision,
      requestId: 'load-snapshot-reconnect',
      roundId,
      type: 'round.subscribe',
      version: 1,
    });
    const reconnectSnapshot = await activeSocket.waitFor(({ type }) => type === 'round.snapshot');
    metrics.record('reconnect', performance.now() - reconnectStartedAt);
    invariants.check(
      reconnectSnapshot.type === 'round.snapshot' &&
        reconnectSnapshot.state.revision > (initialRevision ?? -1),
      'service-rule-reconnect-revision',
      'Reconnect must return a snapshot newer than the disconnected revision',
    );

    const retentionStartedAt = performance.now();
    const locationKeys = await scanLocationKeys(redisClient);
    const ttls = await Promise.all(locationKeys.map((key) => redisClient.pTTL(key)));
    const maximumObservedTtlMs = Math.max(0, ...ttls);
    invariants.check(
      locationKeys.length === configuration.activePlayers &&
        ttls.every((ttl) => ttl > 0 && ttl <= RETENTION.rawLocationRedisTtlMs),
      'service-retention-redis-ttl',
      'Every active player location must be transient and bounded by the contract TTL',
    );
    const durableCoordinates = await postgresPool.query<{ readonly count: number }>(
      `SELECT COUNT(*)::integer AS count
         FROM (
           SELECT payload::text AS value FROM round_events
           UNION ALL
           SELECT payload::text AS value FROM notification_outbox
           UNION ALL
           SELECT redacted_context::text AS value FROM security_audits
         ) durable
        WHERE durable.value ~* '"(latitude|longitude|coordinates?|geohash|precise_location|location_sample)"[[:space:]]*:'`,
    );
    const durableCoordinateFieldCount = durableCoordinates.rows[0]?.count ?? 0;
    invariants.check(
      durableCoordinateFieldCount === 0,
      'service-retention-durable-coordinates',
      'PostgreSQL events, notifications, and audits must not retain coordinate fields',
    );
    await Promise.all(locationKeys.map((key) => redisClient.pExpire(key, 1)));
    await delay(20);
    const locationKeysAfterExpiry = await scanLocationKeys(redisClient);
    invariants.check(
      locationKeysAfterExpiry.length === 0,
      'service-retention-expiry-probe',
      'Transient service coordinates must disappear after their expiry probe',
    );
    metrics.record('retention', performance.now() - retentionStartedAt);

    const metricReport = metrics.report();
    const invariantReport = invariants.report();
    const retentionViolations = invariantReport.failures.filter(({ code }) =>
      code.startsWith('service-retention-'),
    ).length;
    const ruleViolations = invariantReport.failureCount - retentionViolations;
    const observedDurationMs = performance.now() - observedStart;
    const p95BudgetPassed = metricReport.latencyMs.p95 <= configuration.p95BudgetMs;
    const status =
      metricReport.errors === 0 &&
      ruleViolations === 0 &&
      retentionViolations === 0 &&
      p95BudgetPassed
        ? 'passed'
        : 'failed';

    return {
      schemaVersion: 1,
      status,
      configuration,
      measuredEnvironment: {
        implementation: 'fastify-postgresql-redis',
        isolation: 'testcontainers',
        latencyClock: 'monotonic-wall',
        serviceClock: 'controlled',
        nodeVersion: process.version,
        platform: process.platform,
        architecture: process.arch,
      },
      totals: {
        operations: metricReport.operations,
        errors: metricReport.errors,
        ruleViolations,
        coordinateRetentionViolations: retentionViolations,
        observedDurationMs: round(observedDurationMs),
        throughputOperationsPerSecond: round(
          metricReport.operations / Math.max(observedDurationMs / 1_000, 0.001),
        ),
        latencyMs: metricReport.latencyMs,
        p95BudgetMs: configuration.p95BudgetMs,
        p95BudgetPassed,
      },
      scenarios: metricReport.scenarios,
      location: {
        batches: configuration.activePlayers * tickCount,
        samples: configuration.activePlayers * tickCount * configuration.locationSamplesPerBatch,
        intervalSeconds: 10,
        samplesPerBatch: 3,
        websocketCommands: websocketLocationCommands,
      },
      gameplay: {
        infectionAttempts: 2,
        reversed: 1,
        confirmed: 1,
        timerBoundaryTransitions: 1,
      },
      websocket: { snapshots: 2, disconnects: 1, reconnects: 1 },
      notifications: {
        enqueued: observedNotifications.rows.length,
        coordinatePayloadViolations: notificationCoordinateViolations,
      },
      retention: {
        rawLocationTtlMs: RETENTION.rawLocationRedisTtlMs,
        transientEntriesObserved: locationKeys.length,
        transientEntriesAfterExpiryProbe: locationKeysAfterExpiry.length,
        maximumObservedTtlMs,
        durableCoordinateFieldCount,
      },
      oracle: {
        implementation: 'deterministic-independent',
        generatedLatencyExcluded: true,
        ruleChecks: invariantReport.checks - 3,
        ruleViolations,
        coordinateRetentionViolations: retentionViolations,
      },
      invariants: invariantReport,
    };
  } finally {
    await activeSocket?.close().catch(() => undefined);
    await application?.close().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    await redis?.quit().catch(() => undefined);
    await services?.stop().catch(() => undefined);
  }
}

export function formatServiceLoadReport(report: ServiceLoadReport): string {
  return [
    `ZombIO real-service load: ${report.status.toUpperCase()}`,
    `Profile: ${report.configuration.profile}; enrolled: ${report.configuration.enrolledPlayers}; active: ${report.configuration.activePlayers}; scheduled duration: ${report.configuration.durationSeconds}s`,
    `Measured service: ${report.measuredEnvironment.implementation} (${report.measuredEnvironment.isolation}); latency clock: ${report.measuredEnvironment.latencyClock}`,
    `Observed latency: p50 ${round(report.totals.latencyMs.p50)}ms; p95 ${round(report.totals.latencyMs.p95)}ms; p99 ${round(report.totals.latencyMs.p99)}ms; budget ${report.totals.p95BudgetMs}ms (${report.totals.p95BudgetPassed ? 'passed' : 'failed'})`,
    `Observed throughput: ${report.totals.throughputOperationsPerSecond} operations/s over ${report.totals.observedDurationMs}ms; operations: ${report.totals.operations}; errors: ${report.totals.errors}`,
    `Violations: ${report.totals.ruleViolations} rules; ${report.totals.coordinateRetentionViolations} coordinate-retention`,
    `WebSocket: ${report.websocket.snapshots} snapshots; ${report.location.websocketCommands} location commands; ${report.websocket.disconnects} disconnect; ${report.websocket.reconnects} reconnect`,
    `Gameplay: ${report.gameplay.infectionAttempts} infections; ${report.gameplay.reversed} reversed; ${report.gameplay.confirmed} timer-confirmed; ${report.notifications.enqueued} notifications enqueued`,
    `Retention: ${report.retention.transientEntriesObserved} transient entries observed; ${report.retention.transientEntriesAfterExpiryProbe} after expiry probe; ${report.retention.durableCoordinateFieldCount} durable coordinate fields`,
    'The deterministic oracle supplies rule and retention expectations only; its generated latency is excluded.',
  ].join('\n');
}
