# Testing

Install dependencies with `npm ci`. CI uses Node 22.

| Layer | Command | Notes |
| --- | --- | --- |
| Unit | `npm test` | Jest; select a file with `npm test -- path/to/file.spec.ts --runInBand`. |
| Watch | `npm run test:watch` | Jest watch mode. |
| Coverage | `npm run test:cov` | Jest coverage. |
| Debug | `npm run test:debug` | Starts Jest with the inspector paused. |
| End-to-end | `npm run test:e2e` | Defaults to the sql.js test database. |
| Contract | `npm run test:contract` | Docker Compose integration services; runs serially. |
| Load | `npm run test:load` | Starts `dist/main.js`; build the application first. |

For PostgreSQL e2e tests, use a disposable database: the following drops its schema. Run suites serially because they share the database.

```sh
E2E_DB_TYPE=postgres DB_HOST=localhost DB_PORT=5432 \
DB_USERNAME=qml DB_PASSWORD=qml DB_DATABASE=qml_test DB_DROP_SCHEMA=true \
npm run test:e2e -- --runInBand
```

Unit tests need `bwrap` with working unprivileged user namespaces (the sandbox tests) and `xmllint` (QTI schema validation); CI installs `bubblewrap` and `libxml2-utils` and sets `kernel.apparmor_restrict_unprivileged_userns=0`. The contract suite requires Docker with Compose, image/network access, Chromium, and `xmllint` (`libxml2-utils` in CI). It starts Ralph, Ollama and Moodle, and Judge0 when its privileged cgroup probe succeeds. Judge0 tests are conditional on that probe. Service startup and model downloads can take time; the suite uses its own Compose project.

The studio and player accessibility e2e tests launch Chromium using `CHROME_PATH`, defaulting to `/usr/bin/chromium`. Build the browser bundles before testing them.

The load test accepts `LOAD_PORT` (default 31337), `LOAD_DURATION` (seconds, default 10) and `LOAD_CONNECTIONS` (default 10). It starts a local app and webhook receiver and checks delivery recovery. Do not point it at production.

For documentation, run `npm run openapi`, `npm run docs:api`, `npm run docs:check` and `npm run docs:build`. The checker searches for extracted route, configuration, error and webhook-event names and question-type headings; it does not verify the accuracy of their descriptions or discover every possible dynamically constructed name. It validates only JSON examples immediately preceded by a `qml:question` or `qml:questionnaire` marker. It also checks sidebar coverage, some unknown route and environment references, and raw Vue interpolation. Review other examples and claims separately.

## Documentation site

The site lives in `docs/` (VitePress). `npm run docs:dev` serves it with hot reload. `npm run docs:build` writes `docs/.vitepress/dist`; `npx vitepress preview docs` serves that build. Inline code is rendered with `v-pre`, so QML templates such as `{{ labels.12 }}` are safe inside backticks. Mermaid code blocks render as diagrams.

`.github/workflows/docs.yml` runs the same steps on every pull request and, on `main`, deploys the build to GitHub Pages at `https://osyna.github.io/QML/`. One-time repository setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**. For a fork or a custom domain, set `DOCS_BASE` (default `/QML/`) to the site's base path.
