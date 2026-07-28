import {
  createDatabase,
  createPostgresAdminSimulationRepository,
  createPostgresGameRuntimeRepository,
  IdentityRoundsRepository,
  PostgresNotificationRepository,
  ProximitySafetyRepository,
  type RuntimeGameEngine,
} from '@zombio/database';
import type pg from 'pg';

declare const pool: pg.Pool;
declare const engine: RuntimeGameEngine;

const database = createDatabase(pool);
const identity = new IdentityRoundsRepository(database);
const game = createPostgresGameRuntimeRepository(pool, engine);
const admin = createPostgresAdminSimulationRepository(pool, game, 'development');
const notifications = new PostgresNotificationRepository(database);
const safety = new ProximitySafetyRepository(database);

void identity;
void admin;
void notifications;
void safety;
