# Credential rotation

Rotate credentials with overlap where the implementation supports it. The values in these examples came from a disposable instance and are not usable production secrets. Restrict command history and logs containing credentials.

## Signing keys

Database-backed RS256 and EdDSA keys sign new material. Public `GET /.well-known/jwks.json` publishes both active and retired public keys. `SIGNING_KEY_RSA` and `SIGNING_KEY_ED25519` pin the corresponding private key from the environment; the API does not rotate or delete pinned keys.

| State | In JWKS | Signs new material | Removable through API |
| --- | --- | --- | --- |
| Active database key | Yes | Yes, unless that algorithm is environment-pinned | No |
| Retired database key | Yes | No | Yes |
| Environment-pinned key | Yes | Yes | No |

```mermaid
stateDiagram-v2
  [*] --> Active: generate
  Active --> Retired: rotate
  Retired --> Removed: revoke
```

### 1. List existing keys

`GET /signing-keys` requires root and has no body.

```sh
curl -s -H 'x-api-key: root-key' http://localhost:3205/signing-keys
```

Observed 200:

```json
[{"kid":"rs256-0703c72a-334b-4087-a3f6-b8783ff9d472","alg":"RS256","status":"active","pinned":false},{"kid":"eddsa-c15bc7d2-135c-4357-bff8-d4409340b075","alg":"EdDSA","status":"active","pinned":false}]
```

### 2. Rotate

`POST /signing-keys/rotate` requires root and has no body. For each non-pinned algorithm it retires the active database key and generates a new one in a transaction.

```sh
curl -s -X POST -H 'x-api-key: root-key' \
  http://localhost:3205/signing-keys/rotate
```

Observed 201:

```json
[{"kid":"rs256-0703c72a-334b-4087-a3f6-b8783ff9d472","alg":"RS256","status":"retired","pinned":false},{"kid":"eddsa-c15bc7d2-135c-4357-bff8-d4409340b075","alg":"EdDSA","status":"retired","pinned":false},{"kid":"rs256-23218327-d3ba-4fba-9a2c-0965d325a600","alg":"RS256","status":"active","pinned":false},{"kid":"eddsa-7b364697-c2c5-41ea-865c-033541e47cd5","alg":"EdDSA","status":"active","pinned":false}]
```

The rotating instance reloads its keys and publishes Redis invalidation. Other instances refresh on invalidation when Redis is configured; otherwise signing and JWKS access trigger a background refresh after the 60-second cache age. A public-key lookup that misses a `kid` forces a reload. External verifiers have their own JWKS cache policies; coordinate those separately.

### 3. Revoke a retired key

Wait until old signatures and all dependent credentials no longer need verification, including external verifier cache windows. Removing the public key from JWKS can make previously signed certificates or tokens unverifiable.

`DELETE /signing-keys/:kid` requires root and no body. Replace the ID with a retired key from your own listing.

```sh
curl -i -X DELETE -H 'x-api-key: root-key' \
  http://localhost:3205/signing-keys/rs256-0703c72a-334b-4087-a3f6-b8783ff9d472
```

Observed 200 with an empty body. Active or pinned keys return 400; unknown IDs return 404. Missing or invalid keys return 401 and non-root tenant keys return 403.

For pinned PEM rotation, deploy coordinated configuration changes across instances and retain old verification material externally as needed. The API's database retirement mechanism does not preserve the old environment-pinned public key after replacing its PEM.

## Webhook signing secrets

Tenant rotation and global configuration are separate paths. A tenant-specific destination uses tenant secrets; without one, delivery uses `WEBHOOK_URL` and `WEBHOOK_SECRET`.

| Setting | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `WEBHOOK_SECRET` | comma-separated strings | empty | Whitespace trimmed; empty entries ignored | One HMAC signature per secret for the global destination |
| Tenant `webhookSecret` | string | unset | 16–256 characters when set through tenant update | Signs tenant-destination deliveries |
| Previous tenant secret | string | unset | Retained for 24 hours after rotation if one existed | Adds a second signature during overlap |

Each signature is `sha256=` followed by the HMAC-SHA256 hex digest of the raw JSON body. Multiple signatures are comma-separated in `x-qml-signature`. Receivers should compare securely and accept any signature made with an approved secret.

### Tenant runbook

1. Prepare the receiver to accept a new secret.
2. Call `POST /tenant/webhook-secret/rotate` with a tenant admin key, or root-only `POST /tenants/:id/webhook-secret/rotate`. Both take no body.
3. Store the returned secret securely and configure the receiver before the prior secret's 24-hour overlap ends.
4. Verify delivery through the receiver, then remove its old secret after the overlap.

```sh
curl -s -X POST -H 'x-api-key: TENANT_ADMIN_KEY' \
  http://localhost:3205/tenant/webhook-secret/rotate
```

Observed 201:

```json
{"secret":"3NLSlrrjeuxfVnvC-5iBe4iW-DYebKRCr8Sl0BM4Yiw"}
```

```sh
curl -s -X POST -H 'x-api-key: root-key' \
  http://localhost:3205/tenants/acme/webhook-secret/rotate
```

Observed 201:

```json
{"secret":"jpz2IiTivGh5tWeh4Q3hZmAjw9RFmbI7fOEg2Hi6E6c"}
```

Each rotation replaces the single previous secret. Avoid rotating again before receivers have adopted the current secret. Root route returns 404 for an unknown tenant; access failures return 401 or 403.

### Global runbook

1. Configure receivers to accept old and new secrets.
2. Deploy `WEBHOOK_SECRET=NEW,OLD` consistently to all instances.
3. Verify signed deliveries, then deploy `WEBHOOK_SECRET=NEW` and remove the old receiver secret.

There is no global secret-rotation HTTP endpoint. If a tenant has its own webhook URL, this global list does not sign that tenant's deliveries.

## LTI state secret

`LTI_STATE_SECRET` is a comma-separated list. The first entry signs new login state; launch verification accepts the configured secrets. Login state expires after 600 seconds. If unset, each process generates a random secret at startup, so configure a stable shared secret across instances.

1. Deploy `LTI_STATE_SECRET=OLD,NEW` to all instances so each can verify the new value.
2. Deploy `LTI_STATE_SECRET=NEW,OLD` to switch signing.
3. After all old-state logins have expired, deploy `LTI_STATE_SECRET=NEW`.

## Media and user token secrets

| Secret | Rotation impact | Runbook |
| --- | --- | --- |
| `MEDIA_SIGNING_SECRET` | Existing locally signed media URLs no longer verify | Deploy the replacement consistently, then issue fresh URLs; coordinate users with in-flight uploads/downloads |
| `USER_TOKEN_SECRET` | Previously issued user JWTs no longer verify | Update token issuer and API together; reissue user tokens and retry starts |
| `API_KEY` | Old root credential stops authenticating where replaced | Update clients and all instances in a coordinated rollout; do not expose root to browsers |

These settings do not provide a built-in comma-list overlap. See [configuration](/operations/configuration) and [security](/platform/security) for deployment requirements.

## Tenant API key runbook

1. Use an admin credential to create a replacement with `POST /keys`, preserving the intended role.
2. Store the one-time plaintext key and update clients.
3. Verify clients use the replacement, then call `DELETE /keys/:id` for the old numeric ID.
4. Allow for a 60-second authentication cache on other instances if Redis invalidation is unavailable.

See the complete commands, observed responses and error cases in [tenants and keys](/platform/tenants-and-keys).
