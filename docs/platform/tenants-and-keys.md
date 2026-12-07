# Tenants and API keys

A tenant is the scope for staff API operations. Supply `x-api-key` on staff requests. The operator's `API_KEY` is a root credential: it selects the `default` tenant unless `x-tenant-id` names another existing tenant. A tenant key always selects its own tenant; `x-tenant-id` does not move it to another tenant.

If `API_KEY` is unset, a request without a key runs as root in the default tenant. This is open development mode, not a production security boundary. An invalid key is rejected even on a public route; public routes may impose separate session-token or other checks.

## Roles and permissions

The guard orders roles `viewer`, `reviewer`, `author`, `admin`. A role satisfies its own and every lower minimum. Root has admin privileges in its selected tenant and alone satisfies root-only checks. Without an explicit role, staff GET requests require viewer and other methods require author.

| Route group or exception | Viewer | Reviewer | Author | Admin | Root | Other access |
| --- | --- | --- | --- | --- | --- | --- |
| Default staff GET, analytics and reports | Yes | Yes | Yes | Yes | Yes | None |
| Default staff writes, question generation, SCORM export, moderation policy | No | No | Yes | Yes | Yes | None |
| Session list, integrity and attempts; answer list and review; question status; review queue, disputes, grades and resolution | No | Yes | Yes | Yes | Yes | None |
| Tenant keys, own webhook rotation, privacy export and erasure, outbox, LTI platform management | No | No | No | Yes | Yes | None |
| Tenant management and signing-key management | No | No | No | No | Yes | None |
| Health, question types, metrics, JWKS, LTI login/launch/config, practice, media, certificate and respondent session routes, peer reviews, answer submission | Yes | Yes | Yes | Yes | Yes | Public guard; route-specific checks still apply |

For example, `GET /questions/:id` uses the viewer default, while `POST /questions/:id/status` explicitly requires reviewer. `GET /questionnaires/:id/moderation` requires author despite being a GET. See [HTTP API](/reference/http-api) for individual routes and respondent credentials.

## Tenant settings

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `id` | string | none | Create only; `^[a-z0-9][a-z0-9-]{1,62}$` | Tenant slug, 2–63 characters |
| `name` | string | none | Required on create; 1–200 characters | Display name |
| `webhookUrl` | URL | unset | Optional; valid URL; TLD not required | Tenant webhook destination; otherwise global destination |
| `webhookSecret` | string | unset | Optional; 16–256 characters | Tenant webhook signing secret |
| `anonymizeAfterDays` | integer | global setting | Update only; non-negative | Overrides anonymization age |
| `deleteAfterDays` | integer | global setting | Update only; non-negative | Overrides deletion age |
| `previousSecretExpiresAt` | timestamp or null | null | Server managed | End of prior webhook secret overlap |
| `createdAt` | timestamp | creation time | Server managed | Creation time |

## Create and inspect tenants

All commands below use the disposable local root key. Generated secrets and timestamps are examples, not production credentials.

`GET /tenants` is root-only and takes no body.

```sh
curl -s -H 'x-api-key: root-key' http://localhost:3205/tenants
```

Observed 200:

```json
[{"id":"default","name":"Default","webhookUrl":null,"previousSecretExpiresAt":null,"anonymizeAfterDays":null,"deleteAfterDays":null,"createdAt":"2026-12-07T11:04:01.000Z"}]
```

`POST /tenants` is root-only. It creates the tenant and its initial admin key.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `id` | string | required | Slug above; unique | Tenant ID |
| `name` | string | required | 1–200 characters | Display name |
| `webhookUrl` | URL | unset | Valid URL | Optional destination |
| `webhookSecret` | string | unset | 16–256 characters | Optional secret |

```sh
curl -s -X POST http://localhost:3205/tenants \
  -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"id":"acme","name":"Acme","webhookSecret":"0123456789abcdef"}'
```

Observed 201:

```json
{"tenant":{"id":"acme","name":"Acme","webhookUrl":null,"previousWebhookSecret":null,"previousSecretExpiresAt":null,"anonymizeAfterDays":null,"deleteAfterDays":null,"createdAt":"2026-12-07T11:04:29.000Z"},"key":"qml_hpkP7UXVOIm78J0AO2n8YJOzM04liwU0"}
```

Save the returned key immediately. A duplicate slug returns 409 and invalid input returns 400.

`PATCH /tenants/:id` is root-only and accepts any of the updateable settings above. The response masks a configured secret.

```sh
curl -s -X PATCH http://localhost:3205/tenants/acme \
  -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"anonymizeAfterDays":30,"deleteAfterDays":90}'
```

Observed 200:

```json
{"id":"acme","name":"Acme","webhookUrl":null,"previousSecretExpiresAt":null,"anonymizeAfterDays":30,"deleteAfterDays":90,"createdAt":"2026-12-07T11:04:29.000Z","webhookSecret":"***"}
```

An unknown tenant returns 404; invalid settings return 400. See [privacy and retention](/platform/privacy) before setting thresholds.

## Manage tenant keys

`GET /keys` requires admin and lists the selected tenant's key metadata, including revoked keys. It accepts no request body.

```sh
curl -s -H 'x-api-key: TENANT_ADMIN_KEY' http://localhost:3205/keys
```

Observed 200:

```json
[{"id":1,"tenantId":"acme","name":"admin","role":"admin","prefix":"qml_hpkP7U","createdAt":"2026-12-07T11:04:29.000Z","revokedAt":null}]
```

`POST /keys` requires admin. With root, specify `x-tenant-id` to select a non-default tenant.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `name` | string | required | 1–100 characters | Label |
| `role` | string | required | `viewer`, `reviewer`, `author`, `admin` | Minimum-role access |

```sh
curl -s -X POST http://localhost:3205/keys \
  -H 'x-api-key: TENANT_ADMIN_KEY' -H 'content-type: application/json' \
  -d '{"name":"reader","role":"viewer"}'
```

Observed 201:

```json
{"tenantId":"acme","name":"reader","role":"viewer","prefix":"qml_XhrC0F","revokedAt":null,"id":2,"createdAt":"2026-12-07T11:04:29.000Z","key":"qml_XhrC0FhzH4ZE8bEoo_yr5V3qjA5XLDCt"}
```

`DELETE /keys/:id` requires admin, a numeric key ID in the selected tenant, and no body. A missing, foreign or already revoked key returns 404; a non-integer ID returns 400.

```sh
curl -i -X DELETE -H 'x-api-key: TENANT_ADMIN_KEY' http://localhost:3205/keys/2
```

Observed 200 with an empty body.

```mermaid
stateDiagram-v2
  [*] --> Active: create, return plaintext once
  Active --> Revoked: revoke
  Revoked --> [*]
```

The server stores the key's SHA-256 hash and a prefix, not its plaintext. The authentication cache lasts 60 seconds; revocation clears the local cache and publishes Redis invalidation when configured. Without cross-instance invalidation, other instances can retain cached authentication until expiry. Create a replacement, switch clients, then revoke the old key; keep at least one usable admin credential.

## Rotate tenant webhook secrets

`POST /tenants/:id/webhook-secret/rotate` is root-only. `POST /tenant/webhook-secret/rotate` requires admin and acts on the selected tenant. Neither takes a body. The root route returns 404 for an unknown tenant.

```sh
curl -s -X POST -H 'x-api-key: root-key' \
  http://localhost:3205/tenants/acme/webhook-secret/rotate
curl -s -X POST -H 'x-api-key: TENANT_ADMIN_KEY' \
  http://localhost:3205/tenant/webhook-secret/rotate
```

Observed 201 responses, respectively:

```json
{"secret":"jpz2IiTivGh5tWeh4Q3hZmAjw9RFmbI7fOEg2Hi6E6c"}
```

```json
{"secret":"3NLSlrrjeuxfVnvC-5iBe4iW-DYebKRCr8Sl0BM4Yiw"}
```

The previous tenant secret overlaps for 24 hours if one was configured. See the [rotation runbook](/operations/rotation).

## Errors and safe use

| Status | Meaning | Action |
| --- | --- | --- |
| 400 | DTO validation or numeric parameter failure | Correct input |
| 401 | Missing or invalid key, or root selected an unknown tenant | Supply a valid key and tenant |
| 403 | Insufficient role or root-only operation | Use the appropriate credential |
| 404 | Tenant or selected-tenant key not found | Check ID and tenant |
| 409 | Duplicate tenant ID | Choose another slug |

Use the least privileged role, store secrets in a secret manager, and avoid sending the root key to browsers. Treat output and logs containing one-time keys as sensitive.
