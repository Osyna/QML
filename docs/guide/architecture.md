# Architecture

`src/core` is a framework-free TypeScript engine. It validates and grades questions, compiles flows, maintains session state, and implements formats, expressions, variants and practice scheduling. NestJS adapts it to HTTP and persistence through TypeORM. The browser player and Preact studio call the API; the player can also run a portable document locally. See the [core SDK](/sdk/core), [player](/delivery/player) and [studio](/authoring/studio).

```mermaid
flowchart LR
  Studio[Studio] --> API[NestJS API]
  Player[Browser player] --> API
  Client[Client SDK] --> API
  Player -. local documents .-> Core[Core engine]
  API --> Core
  API --> DB[(TypeORM database)]
  API --> Outbox[Outbox]
  Outbox --> External[Webhooks, xAPI, LTI]
```

The entry point is `src/main.ts`; `src/app.module.ts` wires the modules. Core engine registration and grading are in `src/core/engine.ts`, and the session runtime is in `src/core/session.ts`. Transport-specific authorization and persistence remain in the Nest adapter.

## Nest modules

| Module | Entities | Route families | Responsibility |
| --- | --- | --- | --- |
| `CommonModule` | Signing keys | `/signing-keys`, `/.well-known/jwks.json` | Signing-key services shared with other modules. |
| `TenantModule` | Tenant, API key | `/tenants`, `/keys` | Tenant and key administration. |
| `QuestionModule` | Question, questionnaire, version, pool | `/questions`, `/questionnaires`, `/question-pools` | Authoring and snapshots. |
| `AnswerModule` | Answer, session, step, quota, integrity event | `/answers`, `/sessions` | Responses and session delivery. |
| `BankModule` | Question status change | `/questions/:id/status`, `/questions/:id/history` | Question workflow and history. |
| `AuthoringModule` | Uses questions | `/questions/generate` | AI-assisted drafting. |
| `AnalyticsModule` | Reads questionnaires, answers and sessions | `/questionnaires/:id/analytics`, `/questionnaires/:id/report` | Item analysis and reporting. |
| `IntegrationsModule` | Outbox event | `/outbox` | Durable outbound integration delivery. |
| `InteropModule` | LTI platform and nonce | `/lti`, `/questionnaires/:id/scorm` | LTI launches and SCORM packages. |
| `CertificatesModule` | Reads sessions and signing keys | `/sessions/:id/certificate`, `/certificates` | Credential issuance and verification. |
| `PracticeModule` | Practice records | `/practice` | Spaced repetition. |
| `ReviewModule` | Moderation and peer review records | `/review`, `/questionnaires/:id/moderation`, `/sessions/:id/peer-reviews` | Human grading and peer review. |
| `MediaModule` | Media upload | `/media` | Upload and storage. |
| `PrivacyModule` | Uses records from other modules | `/users/:userId` | User export, erasure and retention. |

The module declarations are in the corresponding `src/<area>/*.module.ts` files. Metrics and the idempotency interceptor are registered by `AppModule`; some route families are shared across modules, and the table identifies the implementation owner rather than a separate URL namespace for every module.

## Request lifecycle

`configureApp` enables CORS, then installs JSON, text and raw body parsers. Media local-upload paths bypass these parsers. Static assets are mounted before request-context middleware, HTTP metrics and optional access logging. Nest then applies the global throttling guard and API-key guard, the idempotency interceptor, and a validation pipe with transformation, whitelisting and rejection of unknown properties. `QmlExceptionFilter` formats exceptions. Route decorators and services may impose additional access checks. See [security](/platform/security) and [configuration](/operations/configuration).

## Data relationships

The diagram shows logical references, not a claim that every reference is enforced as a database foreign key.

```mermaid
erDiagram
    TENANT ||--o{ API_KEY : owns
    TENANT ||--o{ QUESTION : scopes
    TENANT ||--o{ QUESTIONNAIRE : scopes
    QUESTIONNAIRE ||--o{ QUESTIONNAIRE_VERSION : publishes
    QUESTIONNAIRE_VERSION ||--o{ SESSION : runs
    SESSION ||--o{ SESSION_STEP : records
    SESSION ||--o{ ANSWER : receives
    SESSION ||--o{ SESSION_INTEGRITY_EVENT : records
    QUESTION ||--o{ ANSWER : answered
    QUESTION_POOL }o--o{ QUESTION : contains
```

A session stores the version ID, random seed, runtime state and a hash of the respondent token. Session steps are stored separately by position, with a unique tenant/session/position index. The service rebuilds the program from the frozen version and seed, and uses an optimistic lock to prevent concurrent writes from silently overwriting one another. Each start snapshots current content; question content and flow remain pinned for that session, while questionnaire settings such as visibility and quotas are read from the current record. A saved draft is stored separately from submitted steps. See [sessions](/delivery/sessions).

The persisted session entity is defined in `src/answer/entities/questionnaire-session.entity.ts`; append-only step records are defined in `src/answer/entities/session-step.entity.ts`. `QuestionnaireSessionService` loads state and writes changes in a transaction. The token hash is stored with `select: false`; the original token is returned to the caller, not stored.

`QuestionnaireService.buildProgram` in `src/question/questionnaire.service.ts` expands the snapshot's pools using the session seed and compiles the result. It does not depend on the mutable current questionnaire to reconstruct a running session.

## Extension points

- Register or override core question handlers with `QmlEngine.register` or constructor `handlers`.
- Supply an `AnswerEvaluator`, `CodeRunner`, or `Transcriber` to the engine. A missing or failing grader can leave a response pending; see [AI grading](/grading/ai-grading) and [code questions](/grading/code-questions).
- `MODERATION_GATE` and `MEDIA_GATE` are dependency-injection boundaries for review and media checks.
- `PrivacyService.registerEraser` registers tenant/user erasure callbacks; `registerSessionPurger` registers session-retention cleanup. `src/app.erasers.ts` registers sessions last because other erasers find their rows through sessions. See [privacy](/platform/privacy).

The injection tokens and contracts live in `src/common/moderation-gate.ts` and `src/common/media-gate.ts`; registration is in their owning modules. Core handler, evaluator, runner and transcriber contracts are in `src/core/question-types/handler.ts`. Extensions that store respondent data should register erasure and retention callbacks before relying on [privacy operations](/platform/privacy).
