import type { LoadProfile, SimulationConfig } from './types';

const PROFILE_DEFAULTS: Readonly<Record<LoadProfile, Omit<SimulationConfig, 'profile'>>> = {
  smoke: {
    seed: 20_260_725,
    enrolledPlayers: 100,
    activePlayers: 25,
    durationSeconds: 30,
    locationBatchIntervalSeconds: 10,
    locationSamplesPerBatch: 3,
    p95BudgetMs: 500,
  },
  benchmark: {
    seed: 20_260_725,
    enrolledPlayers: 10_000,
    activePlayers: 2_000,
    durationSeconds: 1_800,
    locationBatchIntervalSeconds: 10,
    locationSamplesPerBatch: 3,
    p95BudgetMs: 500,
  },
};

export const LOAD_CLI_HELP = `Usage:
  pnpm exec tsx src/service-cli.ts smoke [options]
  pnpm exec tsx src/service-cli.ts benchmark [options]

Options:
  --players <count>           Enrolled simulated players
  --active <count>            Players sending rolling location batches
  --duration-seconds <count>  Simulated scenario duration
  --seed <integer>            Deterministic random seed
  --p95-budget-ms <count>     Overall p95 latency budget
  --help                      Show this help

The alias "full" selects the benchmark profile.`;

function parsePositiveInteger(flag: string, rawValue: string | undefined): number {
  if (rawValue === undefined || !/^\d+$/.test(rawValue)) {
    throw new Error(`${flag} requires a positive integer`);
  }
  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${flag} requires a positive safe integer`);
  }
  return value;
}

function parseSeed(rawValue: string | undefined): number {
  if (rawValue === undefined || !/^-?\d+$/.test(rawValue)) {
    throw new Error('--seed requires a safe integer');
  }
  const value = Number(rawValue);
  if (!Number.isSafeInteger(value)) {
    throw new Error('--seed requires a safe integer');
  }
  return value;
}

export function parseSimulationConfig(argv: readonly string[]): SimulationConfig {
  const requestedProfile = argv[0];
  const normalizedProfile = requestedProfile === 'full' ? 'benchmark' : requestedProfile;
  if (normalizedProfile !== 'smoke' && normalizedProfile !== 'benchmark') {
    throw new Error('The first argument must be smoke, benchmark, or full');
  }
  const profile: LoadProfile = normalizedProfile;

  const defaults = PROFILE_DEFAULTS[profile];
  let enrolledPlayers = defaults.enrolledPlayers;
  let activePlayers = defaults.activePlayers;
  let durationSeconds = defaults.durationSeconds;
  let seed = defaults.seed;
  let p95BudgetMs = defaults.p95BudgetMs;

  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    const rawValue = argv[index + 1];
    switch (flag) {
      case '--players':
        enrolledPlayers = parsePositiveInteger(flag, rawValue);
        break;
      case '--active':
        activePlayers = parsePositiveInteger(flag, rawValue);
        break;
      case '--duration-seconds':
        durationSeconds = parsePositiveInteger(flag, rawValue);
        break;
      case '--seed':
        seed = parseSeed(rawValue);
        break;
      case '--p95-budget-ms':
        p95BudgetMs = parsePositiveInteger(flag, rawValue);
        break;
      default:
        throw new Error(`Unknown option: ${String(flag)}`);
    }
    index += 1;
  }

  if (activePlayers > enrolledPlayers) {
    throw new Error('--active cannot exceed --players');
  }

  return {
    profile,
    seed,
    enrolledPlayers,
    activePlayers,
    durationSeconds,
    locationBatchIntervalSeconds: 10,
    locationSamplesPerBatch: 3,
    p95BudgetMs,
  };
}

export function defaultSimulationConfig(profile: LoadProfile): SimulationConfig {
  return { profile, ...PROFILE_DEFAULTS[profile] };
}
