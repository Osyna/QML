# Configuration

QML reads its process environment and, through Nest's configuration module, `.env.development` followed by `.env`. Process environment values take precedence; among files, the first value wins. Paths are relative to the process working directory unless absolute. Startup validation skips unset and empty values, but individual consumers may handle empty values differently.

The validation column describes startup validation, not every constraint of downstream software. `—` means optional or no startup validation. Non-negative integers are decimal digits only, including `0`; HTTP URLs must have an `http:` or `https:` scheme.

```mermaid
flowchart LR
  P[Process environment] --> C[Configuration]
  D[.env.development] --> C
  E[.env] --> C
  C --> V[Startup validation]
  V --> A[Application services]
```

## Server and authentication

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | string | unset | — | — | `production` enables production configuration safeguards; `test` disables request logging. |
| `PORT` | integer | 3000 | — | Non-negative integer | HTTP listen port. |
| `PUBLIC_URL` | URL | `http://localhost:${PORT}` | Production | HTTP(S) URL | Public base for LTI, SCORM, xAPI identifiers, media and certificates. |
| `API_KEY` | string | unset | Production | Nonempty in production | Root operator key; without it development runs in open mode. |
| `USER_TOKEN_SECRET` | string | unset | Signed respondent tokens are used | — | HS256 verification secret for respondent identity. |
| `CORS_ORIGIN` | comma-separated strings | unset | — | — | Allowed origins; unset reflects the request origin. Entries are split on commas. |
| `BODY_LIMIT` | Express size string | `5mb` | — | — | Limit for JSON, selected text and raw import bodies; streamed local media and Nest's default URL-encoded parser use separate handling. |
| `METRICS_PUBLIC` | boolean string | `false` | — | `true` or `false` | Allows anonymous metrics scraping when `true`. |

## Database

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `DB_TYPE` | string | `sqlite` | — | `sqlite`, `sqljs`, `postgres` | `sqlite` is file-backed sql.js, `sqljs` is in-memory, `postgres` uses PostgreSQL. |
| `DB_SQLITE_PATH` | path | `./database/qml_database.db` | — | — | Autosaved SQLite database file. |
| `DB_HOST` | string | `localhost` | — | — | PostgreSQL host. |
| `DB_PORT` | integer | 5432 | — | Non-negative integer | PostgreSQL port. |
| `DB_USERNAME` | string | `qml_user` | — | — | PostgreSQL username. |
| `DB_PASSWORD` | string | `qml_password` | — | — | PostgreSQL password; replace the example default. |
| `DB_DATABASE` | string | `qml_db` | — | — | PostgreSQL database name. |
| `DB_MIGRATIONS_RUN` | boolean string | `true` | — | `true` or `false` | Run migrations at startup. |
| `DB_SYNCHRONIZE` | boolean string | `false` | — | `true` or `false`; `true` forbidden in production | TypeORM schema synchronization. |
| `DB_LOGGING` | boolean string | `false` | — | `true` or `false` | TypeORM query logging. |
| `DB_DROP_SCHEMA` | boolean string | `false` | — | `true` or `false`; `true` forbidden in production | Drops schema on connection; destructive. |

## Rate limits and capacity

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `RATE_LIMIT` | integer | 600 | — | Non-negative integer | Global per-IP requests per 60 seconds. |
| `SESSION_RATE_LIMIT` | integer | 30 | — | Non-negative integer | Session-start per-IP requests per 60 seconds. |
| `MAX_ACTIVE_SESSIONS` | integer | 3 | — | Non-negative integer | Active sessions per user and questionnaire. |
| `CACHE_TTL_MS` | integer | 5000 | — | Non-negative integer | Questionnaire content cache lifetime in milliseconds. |
| `REPORT_MAX_ROWS` | integer | 50000 | — | Non-negative integer | Report row limit. |

## AI

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `AI_API_KEY` | string | unset | AI integration is used | — | Enables the OpenAI-compatible client and transcription integration. |
| `AI_BASE_URL` | URL | `https://api.openai.com/v1` | — | HTTP(S) URL | OpenAI-compatible API base URL. |
| `AI_MODEL` | string | `gpt-4o-mini` | — | — | Chat model for grading and generation. |
| `AI_TIMEOUT_MS` | integer | 15000 | — | Non-negative integer | AI request timeout in milliseconds. |
| `AI_TRANSCRIBE_MODEL` | string | `whisper-1` | — | — | Audio transcription model. |

## Code execution

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `CODE_SANDBOX` | string | unset | Local execution is used | `local` or unset; cannot coexist with runner URL | Enables the built-in isolated JavaScript and Python runner. |
| `CODE_RUNNER_URL` | URL | unset | External runner is used | HTTP(S) URL; cannot coexist with local sandbox | Judge0-compatible service endpoint. |
| `CODE_RUNNER_TOKEN` | string | unset | Runner requires a token | — | Token for the external runner. |
| `CODE_TIMEOUT_MS` | integer | 5000 | — | Non-negative integer | Local execution timeout in milliseconds. |
| `CODE_MEMORY_MB` | integer | 256 | — | Non-negative integer | Local execution memory limit in MB. |
| `CODE_SANDBOX_CONCURRENCY` | integer | Half available parallelism, rounded down, minimum 1 | — | Non-negative integer | Maximum concurrent local jobs; zero uses the default. |

The local runner requires working bubblewrap isolation, `prlimit`, and Node's permission feature. A container must also permit user namespaces; see [Docker](/operations/docker#local-code-sandbox).

## Media and S3

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `MEDIA_DRIVER` | string | `local` | — | `local` or `s3` | Selects local disk or S3-compatible object storage. |
| `MEDIA_DIR` | path | `./media` | — | — | Local object directory. |
| `MEDIA_MAX_BYTES` | integer | 52428800 | — | Non-negative integer | Maximum media upload size in bytes. |
| `MEDIA_SIGNING_SECRET` | string | `API_KEY`, otherwise random | — | — | Signs local upload URLs. Share it across instances and restarts. |
| `S3_BUCKET` | string | unset | `MEDIA_DRIVER=s3` | Required for S3 | S3 bucket. |
| `S3_REGION` | string | `us-east-1` | — | — | S3 region. |
| `S3_ENDPOINT` | URL | unset | — | HTTP(S) URL | Custom S3-compatible endpoint. |
| `S3_ACCESS_KEY_ID` | string | unset | Explicit S3 credentials used | — | Access key; explicit credentials are passed only when both key and secret are set. |
| `S3_SECRET_ACCESS_KEY` | string | unset | Explicit S3 credentials used | — | Secret paired with access key; otherwise the SDK credential chain is used. |
| `S3_FORCE_PATH_STYLE` | boolean string | `false` | — | `true` or `false` | Enables path-style S3 addressing. |

## Webhooks and outbox

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `WEBHOOK_URL` | URL | unset | — | HTTP(S); requires secret | Global webhook endpoint; tenant settings can override it. |
| `WEBHOOK_SECRET` | comma-separated strings | unset | `WEBHOOK_URL` is set | Each trimmed entry at least 16 characters | Webhook signing secrets; during rotation signatures are sent for all entries. |
| `OUTBOX_POLL_MS` | integer | 1000 | — | Non-negative integer | Outbox polling interval in milliseconds. |
| `OUTBOX_RETENTION_DAYS` | integer | 7 | — | Non-negative integer | Delivered outbox event retention in days. |

## LTI, xAPI and certificates

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `LTI_STATE_SECRET` | comma-separated strings | Random per process | Stable LTI state across instances or restarts | — | First secret signs LTI state; all entries verify it. |
| `XAPI_ENDPOINT` | URL | unset | xAPI delivery is used | HTTP(S); requires `XAPI_AUTH` | xAPI learning record store endpoint. |
| `XAPI_AUTH` | string | unset | `XAPI_ENDPOINT` is set | — | Authorization header sent to the xAPI endpoint. |
| `SIGNING_KEY_RSA` | PEM string | Generated and stored in database | — | — | Pins RS256 private signing key; escaped newlines are accepted. |
| `SIGNING_KEY_ED25519` | PEM string | Generated and stored in database | — | — | Pins EdDSA private signing key; escaped newlines are accepted. |
| `CERT_ISSUER_NAME` | string | `QML` | — | — | Certificate issuer name. |
| `CERT_IDENTITY_SALT` | string | Derived from signing key | — | — | Salt used for certificate identity hashes. |

## Redis, retention and logging

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| `REDIS_URL` | URL string | unset | Shared counters and invalidation are needed | Starts with `redis://` or `rediss://` | Shared throttling and cache/key invalidation. |
| `ANONYMIZE_AFTER_DAYS` | integer | unset | — | Non-negative integer | Global retention age for anonymization; tenant settings can override. |
| `DELETE_AFTER_DAYS` | integer | unset | — | Non-negative integer | Global retention age for deletion; tenant settings can override. |
| `LOG_FORMAT` | string | `text` | — | `json` or `text` | Selects JSON or text logger. |
| `LOG_REQUESTS` | string | enabled | — | — | Exactly `false` disables request logs; `NODE_ENV=test` also disables them. |

## Test and tooling variables

These are consumed by tests or scripts rather than production application configuration.

| Name | Type | Default | Required when | Validation | Effect |
| --- | --- | --- | --- | --- | --- |
| <code>E2E_DB_TYPE</code> | string | `sqljs` | — | — | Overrides the database type in applicable end-to-end tests. |
| <code>TEST_REDIS_URL</code> | URL | falls back to `REDIS_URL` | Redis tests need a separate endpoint | — | Redis integration-test connection. |
| <code>CHROME_PATH</code> | path | `/usr/bin/chromium` | — | — | Chromium executable for browser tests. |
| <code>PG_URL</code> | URL | unset | PostgreSQL migration generation | — | PostgreSQL connection for `scripts/generate-migration.ts`. |
| <code>LOAD_PORT</code> | number | 31337 | — | JavaScript number conversion | Port of the application spawned by `scripts/load-test.ts`. |
| <code>LOAD_DURATION</code> | number | 10 | — | JavaScript number conversion | Load duration in seconds. |
| <code>LOAD_CONNECTIONS</code> | number | 10 | — | JavaScript number conversion | Concurrent load workers. |

## Environment files

| File | Use | Precedence and cautions |
| --- | --- | --- |
| `.env.development` | Loaded by the application whenever present, regardless of `NODE_ENV`. | Takes precedence over `.env`; contains development defaults. Process variables still win. |
| `.env` | Loaded by the application when present; also conventionally used by Docker Compose for interpolation. | Not a substitute for explicitly passing a variable into a container. Do not commit credentials. |
| `.env.example` | Example application settings. | Not loaded automatically; copy or consult it, then replace example credentials. |
| `.env.docker` | Example Docker settings. | Not automatically loaded by the application or Compose; select it explicitly if desired. It does not configure every required production variable. |

## Cross-field validation

Startup reports all validation errors together and refuses to start. For nonempty values, it applies the per-field rules above plus these checks:

| Condition | Requirement |
| --- | --- |
| `MEDIA_DRIVER=s3` | `S3_BUCKET` must be nonempty. |
| Both `CODE_SANDBOX` and `CODE_RUNNER_URL` are nonempty | Invalid: choose one. |
| `WEBHOOK_URL` is nonempty | `WEBHOOK_SECRET` must be nonempty. |
| `WEBHOOK_SECRET` is nonempty | Every comma-separated, trimmed entry must contain at least 16 characters. |
| `NODE_ENV=production` | `API_KEY` and `PUBLIC_URL` must be nonempty; `DB_DROP_SCHEMA` and `DB_SYNCHRONIZE` must not equal `true`. |
| `XAPI_ENDPOINT` is nonempty | `XAPI_AUTH` must be nonempty. |

Validation accepts zero for integer settings; this does not imply zero is useful for every service. An empty value bypasses the validator and can have a different effect from an unset value. Configure positive limits and timeouts appropriate to the deployment.

## Production example

The following sets the production-required variables and a PostgreSQL connection. Inject secrets through your deployment system rather than committing this example; create the database and user first.

```sh
export NODE_ENV=production
export API_KEY='replace-with-a-long-random-operator-key'
export PUBLIC_URL='https://qml.example.org'
export DB_TYPE=postgres
export DB_HOST=postgres.internal
export DB_PORT=5432
export DB_USERNAME=qml_user
export DB_PASSWORD='replace-with-a-strong-database-password'
export DB_DATABASE=qml_db
export DB_MIGRATIONS_RUN=true
export DB_SYNCHRONIZE=false
node dist/main.js
```

Protect the database, configure persistent media or S3, and apply the operational controls in [deployment](/operations/deployment). A public URL being present passes validation; it does not prove DNS, TLS or connectivity work.

## Multiple instances

Use a shared PostgreSQL database and `REDIS_URL` for shared throttling and invalidation. Set the same `API_KEY`, `USER_TOKEN_SECRET`, `MEDIA_SIGNING_SECRET`, and `LTI_STATE_SECRET` on every instance where those features are used. Share pinned signing keys and certificate salt if configured; otherwise instances must use the same persistent database for generated keys. Use shared media storage accessible to every instance, and coordinate secret rotation; a random per-process fallback invalidates links or LTI state across instances and restarts. See [security](/platform/security) and [rotation](/operations/rotation).
