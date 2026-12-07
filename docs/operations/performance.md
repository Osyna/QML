# Performance

## Measure a representative workload

Use the provided load test only against a disposable database. It launches `dist/main.js` itself, overrides the API key, enables schema synchronization, disables migrations, raises rate limits, and creates persistent test content and sessions. Do not point it at production; production configuration forbids the synchronization it enables.

| Variable | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `LOAD_PORT` | number | `31337` | free local port | Port of the spawned API |
| `LOAD_DURATION` | number | `10` | seconds | Worker loop duration |
| `LOAD_CONNECTIONS` | number | `10` | positive worker count | Concurrent session workers and health-probe connections |

Database environment variables are inherited. With an already built `dist/` and a disposable PostgreSQL database:

```bash
DB_TYPE=postgres DB_HOST=localhost DB_PORT=5432 DB_USERNAME=qml \
DB_PASSWORD=example DB_DATABASE=qml_load \
LOAD_CONNECTIONS=50 LOAD_DURATION=20 npm run test:load
```

Confirm the database variable names and credentials for your deployment in [configuration](/operations/configuration). The script creates an MCQ and a questionnaire, repeatedly starts a session, submits one answer and retrieves results. Its local webhook receiver returns 500 during the load period, then 204; the script waits up to 120 seconds for recovery, checks delivery IDs for duplicates, and runs a one-second `autocannon` health probe. It reports per-operation counts, p50, p95, p99 and error rates.

```mermaid
flowchart LR
  W[Concurrent workers] --> S[Start session]
  S --> A[Submit answer]
  A --> R[Get results]
  A --> O[Outbox]
  O --> F[Receiver fails during load]
  F --> D[Receiver accepts retries]
  D --> C[Count unique delivery IDs]
```

## Reference measurement

One run of the script above during development: PostgreSQL 16 and one API process on a single Linux workstation, `LOAD_CONNECTIONS=50`, `LOAD_DURATION=20`. Treat it as an order of magnitude, not a guarantee.

| Operation | p50 | p95 | p99 |
| --- | --- | --- | --- |
| Start session | 43.19 ms | 92.02 ms | 167.99 ms |
| Submit answer | 139.78 ms | 215.99 ms | 267.00 ms |
| Get results | 110.40 ms | 173.96 ms | 270.24 ms |

3,211 sessions completed with 0 errors. The receiver failed during the load period, and after recovery it had received 3,211 `session.completed` deliveries with no duplicate delivery IDs.

## Interpreting results

Record the hardware, configuration, workload and raw results when benchmarking. Delivery is retry-based, not exactly-once: receivers must deduplicate delivery IDs even when a test run observes no duplicates.

Local sandbox runs were measured during development at approximately 75 ms for JavaScript and 1.5 s for Python per run; startup, host resources, input and isolation affect those numbers. Each test is scheduled independently, so a question with several tests can consume multiple sandbox slots. Measure on the deployment hardware.

## Caches and controls

| Setting | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `CACHE_TTL_MS` | integer | 5000 | non-negative | TTL for the latest questionnaire snapshot lookup |
| `REPORT_MAX_ROWS` | integer | 50000 | non-negative | Caps rows read for a report |
| `RATE_LIMIT` | integer | 600 | non-negative | Default per-minute request limit |
| `SESSION_RATE_LIMIT` | integer | 30 | non-negative | Per-minute session-start limit |
| `OUTBOX_POLL_MS` | integer | 1000 | non-negative | Background outbox polling interval |
| `CODE_SANDBOX_CONCURRENCY` | integer | half available CPUs, minimum 1 | positive value selects explicit concurrency; zero falls back | Caps concurrently executing local sandbox tests |
| `CODE_TIMEOUT_MS` | integer | 5000 | non-negative | Local sandbox execution time limit |
| `CODE_MEMORY_MB` | integer | 256 | non-negative | Local sandbox memory limit |
| `REDIS_URL` | URL | unset | `redis://` or `rediss://` | Enables shared throttling and cross-process invalidation |

The questionnaire service also caches up to 200 immutable loaded snapshots in a process-local LRU and coalesces concurrent snapshot loads. Authoring writes invalidate latest-content lookups. Redis coordinates invalidation across processes when configured; without it, allow for local cache TTL and process boundaries.

Use [metrics](/operations/observability) alongside database utilization and outbox age. Change one control at a time and repeat a representative test. The app exposes no database pool-size environment variable; increasing replicas also increases database and downstream demand.
