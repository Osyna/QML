# Deployment

Run QML behind a TLS-terminating reverse proxy, with PostgreSQL and persistent media storage for production. The supplied Compose configurations are starting points, not hardened production deployments. See [configuration](/operations/configuration), [Docker](/operations/docker), [database](/operations/database), and [scaling](/operations/scaling).

```mermaid
flowchart LR
  client[Clients] -->|HTTPS| proxy[TLS reverse proxy]
  proxy --> api[QML API]
  api --> db[(PostgreSQL)]
  api --> redis[(Redis)]
  api --> media[(Media storage)]
```

## Production checklist

1. Provision PostgreSQL, a private database network, backups and a restore target. Provision S3-compatible storage and Redis for multiple replicas.
2. Supply secrets through your deployment's secret manager. Set `NODE_ENV=production`, `API_KEY`, and `PUBLIC_URL`; when `NODE_ENV` is `production`, startup rejects a missing key or public URL. Set `DB_SYNCHRONIZE=false` and `DB_DROP_SCHEMA=false`; production refuses either set to `true`.
3. Set `DB_MIGRATIONS_RUN=true` to apply bundled migrations at startup (the default). Coordinate migrations with the rollout and database backup; do not assume an old binary works with a new schema.
4. Restrict `CORS_ORIGIN`, terminate TLS, configure upload limits, and expose only the proxy. Use identical feature secrets across replicas; see [scaling](/operations/scaling).
5. Check health, logs, metrics, and a representative application workflow after rollout. Test database and media restoration.

| Setting | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | string | unset | `production` enables production guards | Rejects missing API key/public URL and unsafe schema flags |
| `PORT` | integer | 3000 | Non-negative integer | API listening port |
| `PUBLIC_URL` | HTTP(S) URL | `http://localhost:PORT` outside production | Required in production | Public base for LTI, media and certificates |
| `API_KEY` | string | unset | Required in production | Root operator API key; keep secret |
| `DB_TYPE` | enum | `sqlite` | `sqlite`, `sqljs`, `postgres` | Database backend |
| `DB_MIGRATIONS_RUN` | boolean | `true` | `true` or `false` | Run migrations when the application starts |
| `DB_SYNCHRONIZE` | boolean | `false` | Must not be `true` in production | Synchronizes entities directly; experimental only |
| `DB_DROP_SCHEMA` | boolean | `false` | Must not be `true` in production | Drops schema; destructive |
| `CORS_ORIGIN` | comma-separated origins | unset | Set explicit trusted origins in production | Restricts browser cross-origin access |
| `BODY_LIMIT` | Express size string | `5mb` | Valid body-parser limit | Limits parsed JSON, text and raw import bodies, not streamed local media |
| `MEDIA_MAX_BYTES` | integer | 52428800 | Positive file size in practice | Maximum accepted media object size |

## PostgreSQL and process startup

Create a database and least-privilege application role using your PostgreSQL administration procedure. Supply the connection settings below; example passwords in the repository are development credentials. Provision permission for migrations as well as application reads and writes.

```bash
export NODE_ENV=production PORT=3000 DB_TYPE=postgres
export DB_HOST=db.internal DB_PORT=5432 DB_USERNAME=qml_user DB_DATABASE=qml_db
export DB_PASSWORD='replace-from-secret-manager'
export API_KEY='replace-from-secret-manager'
export PUBLIC_URL=https://qml.example.com
export DB_SYNCHRONIZE=false DB_DROP_SCHEMA=false DB_MIGRATIONS_RUN=true
npm run start:prod
```

`npm run start:prod` runs the already-built `dist/main` application. For local development, `npm install` followed by `npm run start:dev` starts the watcher; its prestart builds the player and studio. Defaults use file-backed SQLite; set the PostgreSQL variables above for an external database. See [database connection settings](/operations/database#connection-settings).

### Containers and orchestrators

The default Compose file runs PostgreSQL 16 and builds the API. It publishes PostgreSQL on the host and uses fixed example credentials, so adapt it before production. It sets `PUBLIC_URL` to localhost unless explicitly supplied. Change both database service credentials and API connection credentials together.

```bash
export API_KEY="$(openssl rand -hex 24)"
export PUBLIC_URL=https://qml.example.com
docker compose up -d
docker compose logs -f api
docker compose down
```

The `postgres_data` named volume persists database data; the default Compose file does not configure a persistent media volume. Use S3 or explicitly persist the media directory. `docker compose down -v` deletes named volumes and can destroy data. `docker compose -f docker-compose.sqlite.yml up -d` uses the `sqlite_data` volume for a single-instance database. `docker compose -f docker-compose.dev.yml up -d` starts a hot-reload development stack with debugger port 9229 exposed; do not expose that port publicly.

Build and publish a versioned image with `docker build -t registry.example.com/qml-api:VERSION .` and `docker push registry.example.com/qml-api:VERSION`. In Kubernetes, set environment variables from Secrets, configure a persistent database and object store, use a Service and ingress, and probe `/health`. Replica count alone does not supply the shared dependencies discussed in [scaling](/operations/scaling). Coordinate the first migration-capable startup rather than allowing an uncontrolled migration race.

### systemd

This example assumes an installed Node runtime and an existing built release at `/opt/qml`, owned by a dedicated `qml` user. Protect `/etc/qml/qml.env` from other users; put the production environment above in that file without shell `export` statements.

```ini
[Unit]
Description=QML API
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=qml
Group=qml
WorkingDirectory=/opt/qml
EnvironmentFile=/etc/qml/qml.env
ExecStart=/usr/bin/node /opt/qml/dist/main.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

Install as `/etc/systemd/system/qml.service`, then run `systemctl daemon-reload`, `systemctl enable --now qml` and `journalctl -u qml -f`. Ensure the service user can access its configured media directory, and grant database and network access only as needed.

## Reverse proxy and TLS

Set `PUBLIC_URL` to the external HTTPS origin. Forward `x-request-id`: QML accepts a single value of 1–128 word characters, dots, colons or hyphens; invalid or missing values are replaced with a generated ID and returned in the response. A proxy may instead generate a trusted request ID and overwrite client input.

The following nginx example sets the edge limit to 50 MiB, matching the default media maximum. Increase it when `MEDIA_MAX_BYTES` or `BODY_LIMIT` requires it; otherwise nginx can reject requests before QML sees them. Obtain certificates separately and replace the paths and hostname.

```nginx
server {
    listen 443 ssl;
    server_name qml.example.com;
    ssl_certificate /etc/letsencrypt/live/qml.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/qml.example.com/privkey.pem;
    client_max_body_size 50m;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Request-Id $http_x_request_id;
    }
}
```

Caddy can provision TLS for a publicly resolvable domain. Its `request_body` limit below is an edge limit, independent of QML's own limits. Confirm the directive is supported by your installed Caddy version.

```caddyfile
qml.example.com {
    request_body {
        max_size 50MB
    }
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Request-Id {http.request.header.X-Request-Id}
    }
}
```

## Health check

`GET /health` is public and requires no API key. It checks database connectivity with `SELECT 1`; it does not prove that Redis, media, external integrations or every user workflow are healthy.

| Request field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `x-request-id` | header | generated | 1–128 letters, digits, underscore, dot, colon or hyphen | Echoed for correlation when valid |

```bash
curl -i -H 'x-request-id: deploy-check' http://127.0.0.1:3000/health
```

A local instance returned HTTP 200, header `x-request-id: deploy-check`, and:

```json
{"status":"ok","qml":"1.0","ai":false}
```

| Status | Meaning |
| --- | --- |
| 200 | Database query succeeded; `ai` indicates whether an evaluator is configured |
| 500 | An unhandled database query error can fail the probe |

Compose probes `/health` every 30 seconds with a 10-second timeout and three retries. For metrics and logs, see [observability](/operations/observability). Use separate external checks for dependencies not covered by this endpoint.

## Backup and restore

Back up database and media together according to a documented recovery point objective. Protect dumps and credentials, retain copies outside the running host, and regularly restore into an isolated environment. Stop application writes or use a consistent database snapshot for a coordinated recovery point.

### PostgreSQL

```bash
# Dump from the running Compose database; shell redirection writes on the host.
docker compose exec -T postgres pg_dump -U qml_user qml_db > qml-backup.sql
# Restore into an empty, prepared database after stopping application writes.
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U qml_user qml_db < qml-backup.sql
```

This is a logical database dump, not an S3 backup; restore media separately. PostgreSQL authentication and ownership may require adjustment for the destination. A volume mount alone does not make `pg_dump` connect to a PostgreSQL server: the command needs a running, reachable server.

### File-backed SQLite

Stop all writers before copying the autosaved sql.js database and media files. For the SQLite Compose stack:

```bash
docker compose -f docker-compose.sqlite.yml stop api
docker cp qml-api-sqlite:/app/database/qml_database.db ./qml-backup.db
docker compose -f docker-compose.sqlite.yml start api
# To restore, stop the API again, copy into the same path, then start it.
docker compose -f docker-compose.sqlite.yml stop api
docker cp ./qml-backup.db qml-api-sqlite:/app/database/qml_database.db
docker compose -f docker-compose.sqlite.yml start api
```

Ensure the restored file is writable by the container user. `sqljs` without a file is ephemeral and cannot be recovered after shutdown.

## Upgrade and rollback

1. Review release and migration changes; test the new image and migration on a restored copy, including representative reads and writes.
2. Back up the database and media; record the image version and recovery procedure. Drain traffic or schedule a maintenance window when compatibility is uncertain.
3. Start the new release with migrations enabled in a controlled manner, then check health, logs, metrics and a representative end-to-end operation.
4. If rollback is needed, verify the previous binary supports the migrated schema. If not, restore a consistent database and media backup or use a separately tested reverse migration; reverting only the image does not undo database changes and restoration can lose writes made after the backup.

## Troubleshooting and hardening

| Symptom | Check | Action |
| --- | --- | --- |
| API cannot connect to PostgreSQL | DNS, credentials, network and `docker compose logs postgres` | Run `docker compose exec postgres pg_isready -U qml_user` and inspect server access |
| SQLite cannot open or save | Database directory and service-user permissions | Create the directory and grant the service user access; do not reset a volume to fix permissions |
| Port already in use | Host ports 3000 and 5432 | Change host mappings; `DB_PORT` inside Compose must still match the database container's port |
| Proxy returns 413 | Proxy body limit, `BODY_LIMIT`, `MEDIA_MAX_BYTES` | Raise the relevant limit deliberately and consistently |
| Health passes but delivery fails | Redis, S3, webhook, sandbox and downstream metrics | Check each dependency separately; health only probes the database |

- Use strong, distinct credentials and a secret manager; restrict database, Redis, metrics and debug ports to trusted networks.
- Set `USER_TOKEN_SECRET` when respondents must not self-declare identity. Set `LTI_STATE_SECRET`, signing keys and media signing secrets consistently where used; see [rotation](/operations/rotation).
- Configure a webhook secret of at least 16 characters and verify signatures on receivers. Restrict CORS, enforce HTTPS, set appropriate rate limits and inspect security logs.
- Take and test backups, monitor disk and database growth, and never run destructive volume cleanup as routine troubleshooting.
