# Troubleshooting

Start with API logs and the `x-request-id` returned to the client. Check [health and metrics](/operations/observability), then the [error reference](/reference/errors). Avoid logging API keys, session tokens, upload signatures, webhook secrets or answer payloads.

```mermaid
flowchart TD
  A[Request fails] --> B{API starts?}
  B -- No --> C[Read startup error and configuration]
  B -- Yes --> D[Check health and database]
  D --> E[Inspect status, code and request ID]
  E --> F[Inspect relevant integration and outbox]
```

## Startup configuration

`Invalid configuration` lists all detected problems. Empty or unset values bypass the individual format checks; conditional requirements still apply. Fix every listed line and restart.

| Symptom or message | Cause | Fix |
| --- | --- | --- |
| `DB_TYPE must be sqlite, sqljs or postgres` | Unsupported driver | Select one of those values. |
| `… must be a non-negative integer` | Non-digit value in `PORT`, `DB_PORT`, `AI_TIMEOUT_MS`, `RATE_LIMIT`, `SESSION_RATE_LIMIT`, `MAX_ACTIVE_SESSIONS`, `OUTBOX_POLL_MS`, `OUTBOX_RETENTION_DAYS`, `CACHE_TTL_MS`, `REPORT_MAX_ROWS`, `CODE_TIMEOUT_MS`, `CODE_MEMORY_MB`, `CODE_SANDBOX_CONCURRENCY`, `MEDIA_MAX_BYTES`, `ANONYMIZE_AFTER_DAYS`, or `DELETE_AFTER_DAYS` | Supply decimal digits without sign or fraction. A validated zero is not necessarily a useful operational setting. |
| `… must be an http(s) URL` | Invalid `WEBHOOK_URL`, `AI_BASE_URL`, `XAPI_ENDPOINT`, `PUBLIC_URL`, `CODE_RUNNER_URL`, or `S3_ENDPOINT` | Supply an absolute HTTP or HTTPS URL. |
| `… must be true or false` | Invalid `DB_SYNCHRONIZE`, `DB_MIGRATIONS_RUN`, `DB_LOGGING`, `DB_DROP_SCHEMA`, `METRICS_PUBLIC`, or `S3_FORCE_PATH_STYLE` | Use lowercase `true` or `false`. |
| `LOG_FORMAT must be json or text` | Unsupported logging format | Set `json` or `text`. |
| `CODE_SANDBOX must be "local" (or unset)` | Unsupported local sandbox value | Set `local` or unset it. |
| `MEDIA_DRIVER must be local or s3` | Unsupported storage driver | Set `local` or `s3`. |
| `REDIS_URL must be a redis:// or rediss:// URL` | Wrong URL scheme | Use a Redis URL with the correct scheme. |
| `S3_BUCKET is required with MEDIA_DRIVER=s3` | S3 selected without a bucket | Set `S3_BUCKET` and credentials. |
| `Set either CODE_SANDBOX=local or CODE_RUNNER_URL, not both` | Conflicting code runners | Choose one. |
| `WEBHOOK_SECRET is required with WEBHOOK_URL (receivers must verify signatures)` | Destination configured without signing secret | Configure a secret and verify signatures at the receiver. |
| `every WEBHOOK_SECRET entry must be at least 16 characters` | A comma-separated rotation secret is too short after trimming | Replace each short entry with a strong secret of at least 16 characters. |
| `API_KEY is required when NODE_ENV=production` | Missing production operator key | Provide a strong key through secret management. |
| `PUBLIC_URL is required when NODE_ENV=production (LTI, media, certificates)` | Missing public base URL | Set the externally reachable HTTP(S) URL. |
| `DB_DROP_SCHEMA=true would erase the production database` | Destructive option in production | Disable it; never drop production schema to troubleshoot. |
| `DB_SYNCHRONIZE=true is unsafe in production; use migrations` | Automatic synchronization enabled in production | Disable synchronization and apply migrations. |
| `XAPI_AUTH is required with XAPI_ENDPOINT` | xAPI endpoint lacks authorization | Set the authorization value expected by the endpoint. |

## Database and migrations

| Symptom | Cause | Fix |
| --- | --- | --- |
| Connection refused or authentication fails | Database is not ready, network blocked, or credentials/host/database are wrong | Check database readiness, `DB_TYPE`, host, port, user, password, and database name. For Compose inspect `docker compose ps` and `docker compose logs postgres`. |
| SQLite cannot open or persist | Unwritable path or missing persistent mount | Check ownership and mount permissions for the service user; back up existing data before changing volumes. |
| Missing table or column after upgrade | Migrations were not applied to the active database | Check `DB_MIGRATIONS_RUN`, migration logs and database target; back up and apply the deployment's migrations. Do not enable schema dropping. |
| Port already in use | Another listener owns the API port | Choose an unused `PORT` or stop the conflicting service. |

## HTTP and application failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| 400 validation | Invalid or unknown DTO properties | Read each message, send the documented types and remove unknown fields. |
| 401 | Missing, invalid or revoked key, invalid session token, or failed LTI launch | Send the correct credential for the route and tenant; check expiration and signing configuration. |
| 403 | Insufficient staff role, root-only action, or respondent restriction | Use the required role or permitted respondent/device; do not broaden access blindly. |
| 404 | Wrong route or missing resource, including resources hidden by tenant scope | Check URL, identifier and tenant. |
| 409 | Closed session, stale step, unavailable questionnaire, quota or attempt restriction, or idempotency conflict | Inspect `code`; reload session state or resolve the relevant policy before retrying. |
| 429 | Request throttle or active-session limit | Inspect `code` and retry after the throttle window; finish existing sessions or adjust limits after capacity review. |
| 413 or 415 uploading | File too large or unsupported media type | Check `MEDIA_MAX_BYTES`, actual file size and allowed MIME type; use the documented upload flow. |
| Upload URL or completion fails | Expired/incorrect signature, MIME mismatch, missing session token, inconsistent storage or secrets across replicas | Request a fresh upload URL, send the signed content type and valid session token, and share storage and signing configuration across replicas. |

## Integrations

| Symptom | Cause | Fix |
| --- | --- | --- |
| Webhooks repeatedly fail or become dead | Receiver unavailable, rejects signature, or returns an error | Inspect the tenant outbox and `lastError`, check URL, network and signing secret; repair receiver before retrying. Deduplicate delivery IDs. |
| LTI launch reports invalid launch | Issuer, client, deployment, state, nonce, signature, clock or JWKS mismatch | Compare platform registration and public URLs on both sides; inspect server logs without exposing tokens. |
| Moodle cannot fetch QML JWKS on a private IP | Moodle's outbound URL security policy can block private addresses | Use a hostname and network route permitted by Moodle's security policy; coordinate any private-network exception with its administrator rather than disabling protections globally. |
| AI unavailable or invalid response | `AI_API_KEY` missing, provider unreachable, timeout or malformed provider response | Check key, model, base URL, provider health and `AI_TIMEOUT_MS`; health's `ai` flag indicates configuration, not a successful provider call. |
| Local code execution unavailable | `CODE_SANDBOX` not enabled or required bubblewrap, `prlimit`, Node permissions or namespaces unavailable. Ubuntu 23.10+ blocks unprivileged user namespaces through AppArmor (`kernel.apparmor_restrict_unprivileged_userns=1`); allow them for `bwrap` | Enable the intended runner and its isolation prerequisites; never bypass isolation for untrusted code. Check timeout, memory and concurrency for resource failures. |
| Remote code execution fails | Runner unavailable, wrong token, unsupported language or timeout | Check `CODE_RUNNER_URL`, token, runner language list and network. |
| Redis connection errors or inconsistent multi-instance limits | Redis unavailable, wrong credentials/TLS or replicas use different URLs | Check `REDIS_URL`, reachability and Redis health; shared throttling and cross-process invalidation require a working shared Redis. |

## Example: investigate a failed webhook

1. Retrieve the tenant's dead events with an admin key, as shown in [outbox monitoring](/operations/observability).
2. Read `target`, `attempts`, `nextAttemptAt`, and `lastError`; compare receiver logs using the delivery ID without exposing the payload.
3. Repair connectivity or receiver signature handling, then use the documented outbox retry operation. A retry may deliver more than once, so the receiver must be idempotent.

See [configuration](/operations/configuration), [performance](/operations/performance), and [errors](/reference/errors).
