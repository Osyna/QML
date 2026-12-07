# Development setup

CI uses Node.js 22. Install dependencies with `npm ci`, then run `npm run start:dev`; its prestart hook builds the player and studio. The API listens on port 3000 by default. Configuration examples are in `.env.example`, `.env.development` and `.env.docker`; see [configuration](/operations/configuration) before changing database or security settings.

Local development defaults to SQLite. Set `DB_TYPE=postgres` and the `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD` and `DB_DATABASE` variables to use PostgreSQL. Never use schema dropping or synchronization against production data. See [database and migrations](/operations/database).

## Repository layout

| Path | Contents |
| --- | --- |
| `src/` | API modules, engine and browser applications. |
| `test/` | End-to-end, browser, contract and fixture tests. |
| `scripts/` | Build, migration, load test, release and documentation utilities. |
| `packages/` | Core and player package manifests. |
| `sdk/` | TypeScript API client. |
| `public/` | Static player and studio assets. |
| `docs/` | VitePress documentation. |
| `.github/` | CI and release workflows. |

## Source modules

| Directory | Responsibility |
| --- | --- |
| `analytics` | Reports and question statistics. |
| `answer` | Answers and questionnaire sessions. |
| `authoring` | Content authoring operations. |
| `bank` | Question bank and statistics. |
| `certificates` | Certificate issuance and verification. |
| `common` | Shared configuration, authentication and infrastructure. |
| `core` | Framework-independent engine and formats. |
| `integrations` | External graders, webhook and outbox delivery. |
| `interop` | LTI, SCORM and xAPI integration. |
| `media` | Upload and media storage. |
| `migrations` | Database migrations. |
| `player` | Web component source. |
| `practice` | Spaced repetition. |
| `privacy` | Retention and deletion. |
| `question` | Questions, pools and questionnaires. |
| `review` | Manual and peer review. |
| `sandbox` | Isolated code runner. |
| `studio` | Visual authoring application. |
| `tenant` | Tenants and API keys. |

## Builds and migrations

`npm run build` builds the Nest application, player and studio. Build individual artifacts with `npm run build:player`, `npm run build:studio`, `npm run build:core` or `npm run build:sdk`. The SDK build generates types from the current `openapi.json`; run `npm run openapi` first when the API schema has changed.

After changing entities, run `PG_URL=postgres://user:password@localhost:5432/qml npm run migration:generate -- PascalName`. The generator applies existing migrations to temporary sql.js and the specified PostgreSQL database and writes both dialects into one migration. Review its up and down SQL. Use a disposable PostgreSQL database for generation.

`npm run lint` fixes ESLint findings; `npm run format` writes Prettier formatting to `src/**/*.ts`. For a non-fixing CI-style lint check, use `npx eslint "{src,test}/**/*.ts"`. See [testing](/contributing/testing).
