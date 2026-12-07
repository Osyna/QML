# Database

QML uses TypeORM with PostgreSQL or sql.js. Database rows contain authoring content, respondent data, credentials and integration state; treat database backups as sensitive. Media metadata is in the database, but the object bytes are in local or S3 storage and require separate backups.

## Backends

| `DB_TYPE` | Implementation | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `sqlite` | sql.js with autosaved SQLite file | Default | One application instance; persist and back up the file | Creates the parent directory and saves to `DB_SQLITE_PATH` |
| `sqljs` | In-memory sql.js | No | Disposable only | Database disappears when the process stops |
| `postgres` | PostgreSQL via `pg` | No | Accessible PostgreSQL server | Shared durable database for multiple application instances |

Both SQLite modes use the sql.js driver, not a native SQLite driver. Do not mount the autosaved file into multiple QML processes and assume it becomes a shared concurrent database. For multi-instance deployments use PostgreSQL, Redis and S3 as described in [scaling](/operations/scaling).

## Connection settings

| Name | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `DB_TYPE` | enum | `sqlite` | `sqlite`, `sqljs`, `postgres` | Selects backend |
| `DB_SQLITE_PATH` | path | `./database/qml_database.db` | Writable parent directory | Autosaved database file for `sqlite` |
| `DB_HOST` | string | `localhost` | PostgreSQL host | Database connection host |
| `DB_PORT` | integer | 5432 | Non-negative integer | PostgreSQL port |
| `DB_USERNAME` | string | `qml_user` | Valid database role | PostgreSQL login |
| `DB_PASSWORD` | string | `qml_password` | Replace in production | PostgreSQL password |
| `DB_DATABASE` | string | `qml_db` | Existing database | PostgreSQL database name |
| `DB_MIGRATIONS_RUN` | boolean | `true` | `true` or `false` | Run pending migrations on startup |
| `DB_SYNCHRONIZE` | boolean | `false` | Production rejects `true` | Synchronize schema from entities |
| `DB_DROP_SCHEMA` | boolean | `false` | Production rejects `true` | Drop schema at startup; destructive |
| `DB_LOGGING` | boolean | `false` | `true` or `false` | Enable TypeORM query logging |

Use a secret manager for credentials. The application does not expose a database pool-size environment variable; account for one pool per API process when sizing PostgreSQL.

## Data model

The diagram shows logical associations, not a guarantee of database foreign-key enforcement. Many relationships are stored as IDs or in JSON. Tenant-scoped entities inherit a `tenantId` column; access and lifecycle must be handled through the application, not inferred from diagram cardinalities alone.

```mermaid
erDiagram
    tenant ||--o{ api_key : owns
    tenant ||--o{ question : owns
    tenant ||--o{ questionnaire : owns
    questionnaire ||--o{ questionnaire_version : publishes
    questionnaire ||--o{ questionnaire_session : runs
    questionnaire_session ||--o{ session_step : contains
    questionnaire_session ||--o{ session_quota : reserves
    questionnaire_session ||--o{ session_integrity_event : records
    questionnaire_session ||--o{ answer : submits
    question ||--o{ answer : receives
    question ||--o{ question_status_change : tracks
    answer ||--o{ moderation_grade : receives
    answer ||--o{ peer_assignment : assigns
    answer ||--o| moderation_dispute : disputes
    questionnaire ||--o| moderation_policy : configures
    questionnaire_session ||--o{ media_object : owns
    question ||--o{ practice_card : schedules
```

### Authoring and delivery tables

In the index column, `unique(...)` means the listed combination is unique. Primary keys are indexed by the database. JSON fields are named for orientation, not a stable external SQL API.

| Table / entity | Purpose and key columns | Additional indexes |
| --- | --- | --- |
| `tenant` / `Tenant` | Tenant ID, name, webhook configuration and retention overrides | Primary key `id` |
| `api_key` / `ApiKey` | Tenant API-key metadata, hash, role and revocation | `tenantId`; unique `hash` |
| `question` / `Question` | Question definition, type, status, category, content hash and JSON data | `(tenantId, category)`, `(tenantId, type)`, `(tenantId, contentHash)`, `(tenantId, status)` |
| `question_pool` / `QuestionPool` | Reusable pool with tags, selection definition and metadata | Tenant-scoped |
| `questionnaire` / `Questionnaire` | Questionnaire configuration, flow JSON, publishing and availability settings | Tenant-scoped |
| `questionnaire_version` / `QuestionnaireVersion` | Immutable published document snapshot, version and content hash | unique `(questionnaireId, version)` |
| `questionnaire_session` / `QuestionnaireSession` | Respondent token hash, questionnaire, version, user, state, status, scores and timestamps | `questionnaireId`, `userId`, version reference, `status`; `(tenantId, questionnaireId, userId, status)` |
| `answer` / `Answer` | Submitted answer, grading result, outcome, score and `submittedAt` | `questionId`, `questionnaireId`, `sessionId`, `userId`, `submittedAt`; `(tenantId, questionnaireId, questionId)`, `(tenantId, outcome)` |
| `session_step` / `SessionStep` | Ordered session step and JSON data | unique `(tenantId, sessionId, position)` |
| `session_quota` / `SessionQuota` | Session quota reservations by questionnaire and quota name | `(tenantId, questionnaireId, name)`; unique `(tenantId, sessionId, name)` |
| `session_integrity_event` / `SessionIntegrityEvent` | Session integrity event type, time and optional detail | `(tenantId, sessionId, at)` |
| `question_status_change` / `QuestionStatusChange` | Question status transition, actor key and note | `(tenantId, questionId)` |

### Review, practice and integrations

| Table / entity | Purpose and key columns | Additional indexes |
| --- | --- | --- |
| `moderation_policy` / `ModerationPolicy` | Questionnaire grading, disagreement and peer-review policy | unique `(tenantId, questionnaireId)` |
| `moderation_grade` / `ModerationGrade` | Answer grade, grader, score, criteria and feedback | unique `(tenantId, answerId, grader)` |
| `peer_assignment` / `PeerAssignment` | Answer review slot, assigned session and submission state | unique `(tenantId, answerId, sessionId)` and `(tenantId, answerId, slot)` |
| `moderation_dispute` / `ModerationDispute` | Answer dispute resolution state | unique `(tenantId, answerId)` |
| `moderation_state` / `ModerationState` | Version and grading state per answer | unique `(tenantId, answerId)` |
| `practice_card` / `PracticeCard` | Per-user question/deck scheduling and review history | `(tenantId, userId, due)`; unique `(tenantId, userId, questionId, deck)` |
| `practice_sync` / `PracticeSync` | Per-user last synchronized answer ID | unique `(tenantId, userId)` |
| `media_object` / `MediaObject` | Storage key, MIME type, byte size, upload state and owner/session metadata | unique storage key; `(tenantId, userId)` |
| `lti_platform` / `LtiPlatform` | LTI issuer, client, endpoints, deployment IDs and default questionnaire | unique `(issuer, clientId)` |
| `lti_nonce` / `LtiNonce` | LTI replay-prevention nonce and expiry | Primary key nonce; index on expiry |
| `signing_key` / `SigningKey` | Signing key ID, algorithm, status and private key material | Primary key `kid`; private material is excluded from default selection |
| `idempotency_record` / `IdempotencyRecord` | Request key, method, path, request hash and stored response | unique `(key, method, path)`; creation timestamp |
| `outbox_event` / `OutboxEvent` | Tenant, delivery target, payload, retry state, lease and timestamps | `tenantId`; `(status, nextAttemptAt)` |

TypeORM also maintains a migrations history table. Tenant-scoped base entities carry their own tenant index; review the migration for exact SQL and dialect-specific types when administering the database directly.

## Migrations and schema drift

Migrations are bundled with the application and enabled by default on startup for both sql.js and PostgreSQL. Set `DB_MIGRATIONS_RUN=false` only when your deployment deliberately manages migration execution separately. Do not combine production migrations with `DB_SYNCHRONIZE=true`; startup rejects synchronization or schema dropping in production.

After changing entities, generate both dialects against a disposable PostgreSQL database. The generator runs existing migrations on its target before computing the diff, so never point `PG_URL` at production.

```bash
# Scratch database must already exist and be reachable.
PG_URL=postgres://qml_user:password@localhost:5432/qml_scratch \
  npm run migration:generate AddSomething
```

The name must contain at least two characters, start with an uppercase letter and contain only letters and digits. The script creates an in-memory sql.js database, migrates it and the scratch PostgreSQL database, and writes a timestamped migration containing both SQL variants. If neither has a diff it prints `Schema is up to date`. Review both `up` and `down` SQL before applying it to real data; generated rollback SQL is not a substitute for a backup.

The end-to-end drift assertion in `test/app.e2e-spec.ts` asks TypeORM's schema builder for pending SQL and expects no `upQueries`. Run the relevant test in the project's test environment after changing entities or migrations. A clean schema diff is not evidence that a migration preserves production data.

## Growth, retention and partitioning

Sessions, answers, integrity events, review records, media and outbox payloads grow with use. Monitor table and index size, disk, vacuum behavior and backup duration; include object storage in capacity planning. Delivered outbox events are removed after `OUTBOX_RETENTION_DAYS` (default 7); pending and dead records are not removed by that cleanup. Privacy retention is optional and can anonymize or delete completed sessions based on tenant overrides or global `ANONYMIZE_AFTER_DAYS` and `DELETE_AFTER_DAYS`; the job runs daily and processes batches. See [configuration](/operations/configuration) and [deployment backups](/operations/deployment#backup-and-restore).

No partitioning is configured. PostgreSQL partitioned-table primary keys must include the partition key: partitioning answers by `submittedAt` would require changing the current `id`-only primary-key design and all affected references. Plan such a schema and migration explicitly rather than adding partitions to a live deployment without changing the model.

## Worked example: persistent PostgreSQL

1. Provision an empty database `qml_db` and an application role with the privileges required to apply migrations and operate QML.
2. Set `DB_TYPE=postgres`, `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_DATABASE`, `API_KEY`, and `PUBLIC_URL` as in [deployment](/operations/deployment#postgresql-and-process-startup).
3. Start one migration-capable API instance with `DB_MIGRATIONS_RUN=true`, confirm its startup succeeds, then check the public health endpoint. Add replicas only after the migration completes and shared dependencies are configured.
4. Schedule logical PostgreSQL dumps and separate media backups, then rehearse restoration into an isolated environment before relying on them.
