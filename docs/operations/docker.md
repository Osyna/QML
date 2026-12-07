# Docker

The repository supplies production and development images and separate Compose configurations. Docker 20.10+ and Docker Compose v2 are the documented prerequisites. Run commands from the repository root.

```mermaid
flowchart LR
  Client --> API[QML API :3000]
  API --> DB[(PostgreSQL or SQLite)]
  API --> Media[(Local media or S3)]
  DB --> Backup[Database backup]
  Media --> MediaBackup[Media backup]
```

## Images

| File or stage | Base | Build and runtime behavior |
| --- | --- | --- |
| `Dockerfile`, `builder` | `node:22-alpine` | Copies package manifests, runs `npm ci`, copies the repository and runs `npm run build`. |
| `Dockerfile`, runtime | `node:22-alpine` | Installs bubblewrap and `util-linux-misc` (`prlimit`), runs `npm ci --omit=dev`, copies `dist` and `public`, creates `/app/database` and `/app/media`, and runs as `node`. Exposes 3000, sets `NODE_ENV=production` and starts `node dist/main.js`. Migrations default to running at startup. |
| `Dockerfile.dev`, `development` | `node:22-alpine` | Runs `npm install`, copies the source, exposes 3000 and 9229, and runs `npm run start:dev`. |

A Docker image build invokes the build command inside the builder stage. A rebuild is needed to deploy source changes to the production image.

## Compose configurations

Each file is a standalone selection; pass `-f` on every command when not using the default file. Fixed container names and published ports prevent running conflicting configurations together without changes.

| File | Services | Ports and volumes | Important settings |
| --- | --- | --- | --- |
| `docker-compose.yml` | `api`, PostgreSQL `postgres:16-alpine` | API `3000:3000`, database `5432:5432`; `postgres_data` at `/var/lib/postgresql/data` | Production API, PostgreSQL, schema synchronization off, database health dependency. |
| `docker-compose.sqlite.yml` | `api` | `3000:3000`; `sqlite_data` at `/app/database` | Production API, file-backed SQLite, schema synchronization off. |
| `docker-compose.dev.yml` | `api`, PostgreSQL `postgres:16-alpine` | API `3000:3000`, debug port `9229:9229`, database `5432:5432`; `postgres_dev_data`, source `.:/app`, anonymous `/app/node_modules` volume | Development target, hot reload, database synchronization and SQL logging on. Exposing 9229 does not itself enable a Node inspector. |
| `docker-compose.contract.yml` | `ralph`, `ollama`, `judge-db`, `judge-redis`, `judge`, `judge-worker`, `moodle-db`, `moodle` | Ralph, Ollama and Judge bind dynamically allocated host ports on `127.0.0.1`; Moodle binds `127.0.0.1:18080`; `ralph-data` and `ollama-data` persist their data. | Integration-contract dependencies, not an API deployment. Judge and its worker are privileged and mount `test/contract/judge0.conf` read-only. |

The contract file uses Ralph (`fundocker/ralph:latest`) with filesystem storage and basic authentication, Ollama (`ollama/ollama:latest`), PostgreSQL 16 and Redis 7 for Judge0 1.13.1, and MariaDB 11.4 and Moodle 4.5 from the `bitnamilegacy` images. Its credentials are test fixtures and must not be used in production. Database and Redis services in that file have no named persistence volumes.

### Compose environment

| Service | Explicit environment | Notes |
| --- | --- | --- |
| Production PostgreSQL | `POSTGRES_USER=qml_user`, `POSTGRES_PASSWORD=qml_password`, `POSTGRES_DB=qml_db` | Example credentials; change on both database and API sides before production. Existing PostgreSQL data is not reinitialized by changing these variables. |
| Production API | `NODE_ENV=production`, `PORT=3000`, `DB_TYPE=postgres`, `DB_HOST=postgres`, `DB_PORT=5432`, `DB_USERNAME=qml_user`, `DB_PASSWORD=qml_password`, `DB_DATABASE=qml_db`, `DB_SYNCHRONIZE=false`, `DB_LOGGING=false`, `API_KEY`, `PUBLIC_URL` | Compose requires a nonempty `API_KEY`; `PUBLIC_URL` defaults to `http://localhost:3000`. |
| SQLite API | `NODE_ENV=production`, `PORT=3000`, `DB_TYPE=sqlite`, `DB_SQLITE_PATH=/app/database/qml_database.db`, `DB_SYNCHRONIZE=false`, `DB_LOGGING=false`, `API_KEY`, `PUBLIC_URL` | Uses the same key requirement and public URL fallback. |
| Development PostgreSQL | Same example PostgreSQL username, password and database as production Compose | Separate `postgres_dev_data` volume. |
| Development API | `NODE_ENV=development`, `PORT=3000`, `DB_TYPE=postgres`, `DB_HOST=postgres`, `DB_PORT=5432`, `DB_USERNAME=qml_user`, `DB_PASSWORD=qml_password`, `DB_DATABASE=qml_db`, `DB_SYNCHRONIZE=true`, `DB_LOGGING=true` | No API key is explicitly passed in the file. Source bind-mount also exposes files in the repository to the container. |

`API_KEY` and `PUBLIC_URL` are interpolated from the Compose environment. Other variables are not automatically forwarded just because they exist in the shell: add them to the service's `environment` or an explicit `env_file`, using an override file or deployment configuration. See the [configuration reference](/operations/configuration).

## PostgreSQL quick start

```sh
export API_KEY="$(openssl rand -hex 24)"
export PUBLIC_URL='http://localhost:3000'
docker compose up -d --build
docker compose ps
docker compose logs -f api
```

Before exposing this deployment, replace the example database credentials, restrict the published database port, set the externally reachable HTTPS `PUBLIC_URL`, and mount persistent media or use S3. Keep the operator key safe and stable. The stock database credentials and open PostgreSQL port are not production security controls.

The API and PostgreSQL use `restart: unless-stopped`. Compose waits for `pg_isready` to report the database healthy before starting the API. Check the API with `GET /health`; it is public and needs no API key.

```sh
curl -i http://localhost:3000/health
```

With the local SQL.js instance used for this documentation, the observed response was HTTP 200:

```json
{"status":"ok","qml":"1.0","ai":false}
```

The `ai` value depends on configuration. The health endpoint also checks database connectivity; a database failure produces an unhealthy response. See [observability](/operations/observability) for monitoring and error details.

## SQLite quick start

```sh
export API_KEY="$(openssl rand -hex 24)"
export PUBLIC_URL='http://localhost:3000'
docker compose -f docker-compose.sqlite.yml up -d --build
docker compose -f docker-compose.sqlite.yml ps
docker compose -f docker-compose.sqlite.yml logs -f api
docker compose -f docker-compose.sqlite.yml down
```

The SQLite file is persisted in the `sqlite_data` volume. The service uses sql.js with file autosave, not a separate SQLite server. Use PostgreSQL for multiple API instances; do not treat independent local SQLite files as a shared database.

## Development workflow

```sh
docker compose -f docker-compose.dev.yml up -d --build
docker compose -f docker-compose.dev.yml logs -f api
# Edit source files on the host; the bind mount exposes them to the watcher.
docker compose -f docker-compose.dev.yml down
```

The API runs `npm run start:dev` with a source bind mount and a separate anonymous dependency volume. If dependencies change, rebuilding alone may leave the existing anonymous volume in use; recreate the service and its anonymous volumes deliberately. Development synchronization alters the schema and is not suitable for production data.

## Direct image build and run

```sh
docker build -t qml-api:local .
docker volume create qml-database
docker volume create qml-media
docker run -d --name qml-api-local -p 3000:3000 \
  -e API_KEY="$(openssl rand -hex 24)" \
  -e PUBLIC_URL=http://localhost:3000 \
  -e DB_TYPE=sqlite -e DB_SQLITE_PATH=/app/database/qml_database.db \
  -v qml-database:/app/database -v qml-media:/app/media qml-api:local
docker logs -f qml-api-local
```

The named volumes preserve data after container removal. Ensure mounted directories are writable by the image's `node` user. For a remote deployment use a real public URL and secure secret injection. The runtime starts migrations by default.

## Health checks and service operations

| Service | Probe | Schedule | Startup behavior |
| --- | --- | --- | --- |
| PostgreSQL in default and development Compose | `pg_isready -U qml_user` | Every 10 seconds, 5-second timeout, 5 retries | API waits for healthy PostgreSQL. |
| API in default Compose | `wget` against `http://localhost:3000/health` | Every 30 seconds, 10-second timeout, 3 retries, 40-second start period | Health includes database connectivity. |
| API in SQLite Compose | Same API probe | Every 30 seconds, 10-second timeout, 3 retries, 30-second start period | Independent of PostgreSQL. |
| Development API | No Compose healthcheck | — | Check the HTTP endpoint manually. |

```sh
docker compose ps
docker compose logs --tail=100 api
docker compose logs -f
docker compose exec postgres pg_isready -U qml_user
docker compose exec postgres psql -U qml_user -d qml_db -c 'SELECT 1'
docker compose exec postgres psql -U qml_user -d qml_db -c 'SELECT count(*) FROM pg_stat_activity'
docker inspect --format='{{.State.Health.Status}}' qml-api
docker stats qml-api qml-postgres
docker compose exec api sh
docker compose exec postgres bash
docker compose restart api
```

Use the matching `-f` file for non-default configurations. For SQLite there is no `postgres` service. Bind another host port, for example `8080:3000`, to resolve a host port conflict; keep the API container port and its internal health probe consistent if changing `PORT`.

## Persistence and backup

`docker compose down` removes the containers but retains named volumes. `docker compose down -v` removes the Compose project's named volumes and destroys the data they contain. `--rmi all` also removes service images. Never use these removal options before verifying backups and the selected project.

::: warning
Neither production Compose file mounts `/app/media`. Local uploads stored there disappear when the container is replaced. Add a persistent, writable media mount or configure S3, and back it up separately from the database.
:::

For PostgreSQL, a logical backup and restore use matching credentials and a prepared target database:

```sh
docker compose exec -T postgres pg_dump -U qml_user qml_db > backup.sql
# Restore to an appropriately prepared target; this can overwrite or conflict with data.
docker compose exec -T postgres psql -U qml_user -d qml_db < backup.sql
```

For file-backed SQLite, stop the API before copying or restoring the file to avoid an inconsistent copy or a live process overwriting the restored file. Back up the entire `sqlite_data` volume, including any relevant filesystem state, with a volume-aware backup method; restore it while the service is stopped, preserve permissions for `node`, and restart the API. Test restoration in a separate environment. Also back up any signing-key and secret material required to validate existing tokens and certificates.

External bind-backed volumes can be configured through Compose `driver_opts`, but the host path must exist, remain available and have correct ownership. Protect backups as sensitive data.

## Local code sandbox

`CODE_SANDBOX=local` needs bubblewrap, `prlimit`, Node permissions, and a working isolated user/network namespace. The production image installs the binaries, but the host kernel and container runtime must permit the namespace operations. The sandbox checks isolation at runtime and refuses execution if the prerequisites fail; installing bubblewrap alone does not guarantee availability. The development image does not install these packages in its Dockerfile. Alternatively configure a Judge0-compatible `CODE_RUNNER_URL`; the two settings are mutually exclusive. Avoid privileged containers as a blanket workaround.

## Upgrading and scaling

1. Back up the database, media and required secrets; verify a restore in a separate environment.
2. Review release and migration changes, then build and deploy the new image with `docker compose up -d --build api`.
3. Check `docker compose ps`, API logs and the health endpoint. Migrations run at startup unless disabled; use a coordinated deployment strategy for schema changes and rollback.

For multiple API instances, use shared PostgreSQL, Redis for shared counters and invalidations, shared media storage, and consistent signing and integration secrets. The stock Compose file fixes `container_name` and host port `3000:3000`, so it cannot simply be scaled by setting replicas: remove those conflicts and put a configured load balancer in front. Coordinate migrations and key rotation across instances. See [configuration](/operations/configuration#multiple-instances) and [deployment](/operations/deployment).

## Troubleshooting

| Symptom | Checks and remedies |
| --- | --- |
| Port already in use | Identify the listener with `lsof -i :3000` or `lsof -i :5432`; stop the conflicting service or change the host port mapping. |
| API exits or stays unhealthy | Inspect `docker compose logs api`, `docker compose ps` and container health. Verify `API_KEY`, `PUBLIC_URL`, database connectivity and migrations. Rebuild with `docker compose build --no-cache api` if the image is stale. |
| PostgreSQL unavailable | Check `docker compose ps postgres`, `docker compose logs postgres`, and `pg_isready`; ensure the API and database credentials match. Changing initial credentials in Compose does not change an initialized database. |
| SQLite or media permission denied | Check ownership and write permissions of the mounted host directory or volume for the image's `node` user. A non-root container may not be able to `chown` it; correct permissions from the host or a controlled administrative container. |
| Local code execution fails | Check user namespace policy and sandbox prerequisites above, rather than assuming binaries alone enable isolation. |
| Data disappeared after recreation | Check whether the relevant data was in a named volume or external storage. The default Compose files do not persist local media. Restore a verified backup. |

See [database](/operations/database), [configuration](/operations/configuration), and [deployment](/operations/deployment).
