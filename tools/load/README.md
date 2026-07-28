# Load simulation

The load package keeps a deterministic in-memory rules and retention oracle and
adds a measured real-service driver. The driver starts isolated PostgreSQL and
Redis containers, composes the Fastify API, and exercises enrollment, rolling
location batches, gameplay, WebSocket snapshots and reconnects, server timers,
notification outbox activity, and coordinate expiry.

Run the deterministic oracle directly from this directory:

```sh
pnpm exec tsx src/cli.ts smoke --players 100 --active 25 --duration-seconds 30
```

Run measured real-service profiles from the repository root:

```sh
node scripts/run-load-smoke.mjs
node scripts/run-load-benchmark.mjs
```

Both service commands print observed wall-clock p50, p95, p99, throughput,
errors, rule violations, and coordinate-retention violations followed by the
complete JSON report. The benchmark uses the sealed 10,000 enrolled, 2,000
active, 10-second batch interval, 1,800-second scheduled duration, and 500ms p95
budget. Its controlled service clock advances the schedule without substituting
simulated operation latency. Generated latency from the deterministic oracle is
never included in service performance results.
