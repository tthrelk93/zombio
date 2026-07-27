# Load simulation

The load tool runs a deterministic in-memory reference environment. It models
enrollment, rolling location batches, gameplay decisions, reconnects, server
timers, notification contracts, transient coordinate retention, and latency.
The rule oracle and retention checks are independent of simulated operation
success, so a successful operation cannot hide a rule or privacy failure.

Run the small validation profile from this directory:

```sh
pnpm exec tsx src/cli.ts smoke --players 100 --active 25 --duration-seconds 30
```

Run the milestone benchmark profile with the final required population,
duration, and latency budget:

```sh
pnpm exec tsx src/cli.ts benchmark --players 10000 --active 2000 --duration-seconds 1800 --p95-budget-ms 500
```

Both commands print a readable summary followed by the complete JSON report.
The reported throughput uses simulated duration so repeated runs with the same
seed are byte-for-byte comparable. The reference environment is identified in
both report forms; it is not a claim about a deployed API.
