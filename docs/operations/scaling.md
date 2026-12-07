# Scaling

Multiple API processes need a shared PostgreSQL database, shared Redis, shared S3-compatible media storage and consistent configuration. Redis coordinates rate counters and invalidation messages; it is not the authoritative store for sessions or cached content. Local process caches, sandboxes and background timers remain per instance.

```mermaid
flowchart LR
    client[Clients] --> lb[Load balancer]
    lb --> a[API instance A]
    lb --> b[API instance B]
    a & b --> db[(PostgreSQL)]
    a & b --> redis[(Redis)]
    a & b --> s3[(S3-compatible storage)]
    a & b --> receiver[Webhook receiver]
```

## Shared and local state

| State | Location | Default / limit | Constraints | Effect |
| --- | --- | --- | --- | --- |
| Sessions, answers, content, API-key records, outbox | PostgreSQL | Database-backed | Use the same database on all instances | Requests do not require load-balancer affinity just to find a session |
| Rate-limit counters | Redis when `REDIS_URL` is set | Without Redis, process-local | All replicas must use the same Redis deployment | Shared throttler counters and block duration across instances |
| Content cache | Each API process | `CACHE_TTL_MS=5000`, up to 1000 entries per cache | Redis broadcasts invalidations, not content values | Each process fetches and caches its own values |
| API-key and signing-key caches | Each API process | Time-based refresh | Redis broadcasts invalidations | Mutations invalidate caches in other subscribed processes |
| Compiled session program cache | Each API process | LRU, 200 programs | Not shared | Every replica consumes memory and warms independently |
| Loaded questionnaire snapshot cache | Each API process | LRU, 200 snapshots | Snapshots are immutable | No cross-process sharing of loaded objects |
| Local code sandbox | Each API process | Per-process sandbox concurrency | Applies when `CODE_SANDBOX=local` | Interpreter child processes and capacity multiply with replicas |
| Media bytes | S3-compatible object storage | Local directory by default | Set `MEDIA_DRIVER=s3` and the same bucket/configuration for all replicas | Each instance accesses the same objects |
| Background jobs | Each API process | Timers start in every replica | Database coordination varies by job | Increasing replicas also increases polling and maintenance load |

See [configuration](/operations/configuration) for all settings and [database](/operations/database) for persistence details. Without Redis, rate limits are per process and invalidations affect only the local process; use an edge limiter if a global rate limit is required without Redis. Rate limiting and invalidation depend on Redis availability, so monitor it as a production dependency rather than assuming a transparent fallback.

## Redis behavior

Set the same `REDIS_URL` on every API instance. The throttler uses Redis keys prefixed `qml:throttle:` and a Lua script to atomically increment hits, expire windows and create temporary block keys. The first hit starts the window; a request exceeding the limit sets the block for the configured duration. Other applications sharing Redis should avoid colliding with this namespace.

Each process also maintains Redis publisher and subscriber connections. Authoring updates publish `qml:content`, key-management changes publish `qml:api-keys`, and signing-key changes publish `qml:keys`; subscribers invalidate their own in-memory caches. Redis pub/sub is an invalidation signal, not persistent history or a shared cache: a disconnected subscriber can miss a message, so TTL-based refresh still matters. Content cache expiry is controlled by `CACHE_TTL_MS`.

## Outbox workers and duplicate delivery

Every instance polls the shared outbox, default once per second (`OUTBOX_POLL_MS=1000`). Each drain selects up to 20 due pending rows, then conditionally claims each row by updating its lease only when it is still pending and unlocked or expired. The 60-second lease prevents another worker from claiming it during normal processing; it is not a permanent lock or exactly-once guarantee.

```mermaid
stateDiagram-v2
    [*] --> pending: event queued in transaction
    pending --> pending: claim lease and attempt
    pending --> delivered: target succeeds
    pending --> pending: transient failure and retry delay
    pending --> dead: permanent failure or retries exhausted
    dead --> pending: operator retries
```

Retries use delays of 5 seconds, 30 seconds, 2 minutes, 10 minutes, 1 hour, 6 hours and 24 hours; a permanent failure or failure after the final retry becomes dead. Delivered rows are cleaned after `OUTBOX_RETENTION_DAYS` (default 7), with cleanup checked at most hourly per worker. Dead and pending events require monitoring and may require operator action.

A receiver may get the same event twice if delivery succeeds but acknowledgement fails, or if work exceeds the lease and another worker claims it. Deduplicate using the delivery identifier and make receiver operations idempotent. Graceful shutdown stops polling and waits for in-flight work, but abrupt termination may still cause a retry. See [observability](/operations/observability) for monitoring.

## Secrets and media

| Setting | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `API_KEY` | string | unset | Required in production; identical across replicas | Operator authentication and fallback for some feature secrets |
| `USER_TOKEN_SECRET` | string | unset | Identical wherever respondent identity tokens are used | Consistent token verification |
| `MEDIA_SIGNING_SECRET` | string | falls back to `API_KEY`, then random | Use an explicit identical secret | Consistent local media URL signing |
| `LTI_STATE_SECRET` | string | feature-dependent fallback | Explicit identical secret when using LTI | Consistent LTI state validation |
| `SIGNING_KEY_RSA`, `SIGNING_KEY_ED25519` | key material | unset | Same configured keys on all replicas | Consistent signing configuration |
| `PUBLIC_URL` | HTTP(S) URL | localhost outside production | Required in production; same external origin | Correct public media, LTI and certificate URLs |
| `MEDIA_DRIVER` | enum | `local` | Use `s3` for multi-instance deployment | Stores media in shared S3-compatible storage |
| `S3_BUCKET` | string | unset | Required with `MEDIA_DRIVER=s3` | Shared object bucket |
| `REDIS_URL` | Redis URL | unset | `redis://` or `rediss://`; shared by replicas | Shared throttling and pub/sub invalidations |

Also keep S3 endpoint, region, credentials and path-style settings consistent. The default local media directory belongs to a single host/container and is not shared just because database metadata is shared. Configure and test bucket permissions and backup/restore separately. See [rotation](/operations/rotation) for rotation implications.

## Worked example: two instances

1. Provision PostgreSQL, Redis and an S3-compatible bucket on private networks. Configure both API processes with the same database credentials, `REDIS_URL`, `MEDIA_DRIVER=s3`, `S3_BUCKET`, S3 connection settings, `PUBLIC_URL` and applicable secrets.
2. Start one instance with migrations enabled and wait for startup and its health check. Start the second against the same schema; ensure both instances use the same release and settings.
3. Route HTTPS traffic to both instances through a load balancer. Create and publish content, then access it through each backend; test media upload/download and webhook delivery across the deployment. Validate receiver deduplication by retrying a delivery in a safe test environment.
4. Observe database connections, Redis connectivity, API latency, memory per process, sandbox saturation and outbox backlog. Repeat after a rolling restart and before raising replica count.

## Capacity planning

Capacity depends on hardware, network, content, grading and external integrations. Benchmark with a representative workload rather than treating a test run as a capacity guarantee.

Start with measured production-like traffic and increase replicas only while watching shared PostgreSQL connections and write latency. Each process has its own caches, sandbox capacity, poller and timers, so replica count also multiplies memory and background load. Benchmark long-running grading and recovery under failure separately; consult [performance](/operations/performance) and [observability](/operations/observability).
