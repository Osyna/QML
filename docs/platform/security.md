# Security

QML separates operator and tenant staff credentials from respondent credentials. Run the API behind a TLS-terminating trusted proxy, restrict access to databases and infrastructure, and assign each integration only the privileges it needs. CORS and application rate limits are not firewalls.

```mermaid
flowchart LR
  Client[Client] --> Proxy[TLS reverse proxy]
  Proxy --> API[QML API]
  API --> Auth[Credential and role checks]
  Auth --> Tenant[Request tenant context]
  Tenant --> DB[(Tenant-scoped records)]
  API --> Outbound[Configured integrations]
```

## Authentication and authorization

| Credential | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `API_KEY` | operator secret in `x-api-key` | absent | Production requires it; compare confidentially | Root operator; can select a tenant with `x-tenant-id`. |
| Tenant API key | opaque bearer in `x-api-key` | none | Tenant and role bound; database stores SHA-256 hash | Staff access within its tenant. |
| Session token | opaque bearer in `x-session-token` | generated on session start | Stored as SHA-256 hash; keep private | Respondent access to the associated session. |
| User token | HS256 JWT | none | Signed with `USER_TOKEN_SECRET`; nonempty `sub` | Establishes respondent identity for session start and practice; see [user tokens](/platform/user-tokens). |
| LTI launch | signed LTI/OIDC tokens | unconfigured | Registered platform and verified launch | Establishes LMS launch context; see [LTI](/integrations/lti). |

::: danger
When `API_KEY` is unset, requests without a key receive root administrator access in development mode. Never expose this mode to untrusted networks. Set a strong operator key before deployment; an invalid supplied key is rejected even on public routes.
:::

| Role | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `viewer` | tenant role | none | Lowest role | Default minimum for protected reads. |
| `reviewer` | tenant role | none | Includes viewer privileges | Access to reviewer-marked routes. |
| `author` | tenant role | none | Includes reviewer privileges | Default minimum for protected writes. |
| `admin` | tenant role | none | Includes author privileges | Tenant administration, not root-only operations. |
| Root | operator key | none | Not a tenant role; tenant must exist | Tenant selection and root-only operations. |

Individual routes may require an explicit role or be public; see [tenants and keys](/platform/tenants-and-keys) for the role matrix. Public session routes still check session credentials where applicable. Token claims are not encrypted; avoid placing secrets or personal data in them.

## Tenant boundary

The API key guard resolves a tenant key to its fixed tenant and role. A root operator may select a tenant; otherwise the request starts in `default`. Request context is carried through `AsyncLocalStorage`; tenant-owned entities carry an indexed `tenantId`, with a before-insert hook assigning the current tenant when absent. Services must still filter queries by tenant: this is application-level isolation, not database row-level security.

Public routes can find a questionnaire or session by ID and adopt that record's tenant for the rest of the request. `adoptTenant` rejects a non-root staff key trying to switch to a different tenant, while anonymous and root requests can adopt the record's tenant. Protect public identifiers and session tokens; an opaque ID alone is not a substitute for authorization. Background jobs must propagate tenant context explicitly.

## Inbound protections

| Setting | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `RATE_LIMIT` | number | `600` | Requests per 60 seconds | Global throttler limit per IP. |
| `SESSION_RATE_LIMIT` | number | `30` | Requests per 60 seconds | Overrides the global limit on session creation. |
| `REDIS_URL` | string | absent | Redis must be reachable | Enables shared throttler storage across API instances; without it storage is local to each process. |
| `BODY_LIMIT` | string | `5mb` | Express body-parser size syntax | Limit for JSON, selected text, and raw import bodies; signed local media uploads bypass these parsers and have their own limit. |
| `CORS_ORIGIN` | comma-separated string | absent | Origins are split on commas | When set, permits listed origins; when absent, reflects the requesting origin. |

The global validation pipe transforms input and sets `whitelist` and `forbidNonWhitelisted`, rejecting undeclared DTO fields rather than silently accepting them. Individual DTO decorators define further constraints. Free-form content and URLs are not automatically safe to render or fetch merely because the DTO accepted them.

### Worked example: rejected field

`POST /sessions` is public. This intentionally invalid request demonstrates the validation boundary, not a successful session.

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `questionnaireId` | integer | none | Required | Selects a questionnaire. |
| `surprise` | boolean | not allowed | Not a DTO field | Rejected before session creation. |

```bash
curl -X POST http://localhost:3203/sessions \
  -H 'Content-Type: application/json' \
  -d '{"questionnaireId":1,"surprise":true}'
```

Observed response, HTTP 400:

```json
{"message":["property surprise should not exist"],"error":"Bad Request","statusCode":400}
```

A successful start is 201; a missing questionnaire is 404, invalid identity token 403, and throttling 429. See [sessions](/delivery/sessions) for all fields and [errors](/reference/errors) for coded failures.

## Outbound requests and execution

Webhook delivery sends to configured tenant or global URLs. Do not treat URL syntax validation as an SSRF boundary: only trusted administrators should configure endpoints, and outbound network policy should block private, metadata and otherwise sensitive destinations, including redirects. Configured AI, LTI, code-runner and object-storage services are also outbound trust boundaries. The built-in AI transcriber resolves QML-owned media and rejects external media URLs; a custom core transcriber is responsible for its own policy.

Code execution is not enabled just by defining a code question. `CODE_RUNNER_URL` selects an external Judge0-compatible runner; otherwise `CODE_SANDBOX=local` opts into the local WASM runner. The local runner uses QuickJS or Pyodide in isolated child processes, with Linux `bwrap`, resource limits and Node permissions; time and memory settings are configurable. Provision and verify the host isolation prerequisites, restrict the runtime environment, and isolate the host or container as an additional boundary. An external runner must provide its own isolation. See [configuration](/operations/configuration) and [Docker](/operations/docker).

## Signed media, webhooks and certificates

Signed media upload URLs are bearer credentials. They grant the operation represented by the signature until expiry; send over TLS, avoid logs and share only with the intended uploader. Local uploads stream separately from the general request-body parser. Storage, upload limits and cleanup are covered in [media](/delivery/media).

Webhook signatures are HMAC-SHA256 over the **raw JSON request body**, not a parsed and reserialized object. When secrets exist, `x-qml-signature` contains comma-separated `sha256=<hex>` values, including previous and current signatures during an applicable rotation overlap. Verify each candidate with a constant-time comparison using your configured secret; reject missing or invalid signatures, deduplicate deliveries using `x-qml-delivery`, and protect the receiver from replay. If no secret is configured, the signature header is omitted. See [webhooks](/integrations/webhooks) and [rotation](/operations/rotation).

Certificates are signed with EdDSA keys and verifiable using published public keys. Retain old verification keys for as long as old certificates need to verify; deleting one can break verification. Signing keys and the database containing private material require restricted access and protected backups. See [certificates](/delivery/certificates) and [rotation](/operations/rotation).

## Headers, secrets and operations

The API accepts `x-request-id` only when it matches `[\w.:-]{1,128}`; otherwise it creates a UUID. It exposes `x-request-id`, `x-qml-skipped`, and `idempotent-replayed` to CORS clients. Do not assume the API configures a complete security-header policy; set CSP, HSTS and other appropriate headers at the proxy, and test them against your deployment.

Use a secret manager or protected environment injection. Avoid logging bearer tokens, API keys, signed URLs, webhook secrets, or sensitive answers. Restrict logs, metrics, backups, operator endpoints, and the secret store. Rotate tenant keys by issuing a replacement, migrating clients, then revoking the old key; coordinate operator key changes across instances. Rotation of `USER_TOKEN_SECRET` invalidates outstanding user JWTs without an overlap, but does not revoke already issued session tokens. Follow [rotation](/operations/rotation) for webhook and signing-key procedures.

## Threat model and known limits

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Stolen staff or respondent bearer credential | TLS, least privilege, hashed stored tenant/session tokens | A stolen live credential remains usable until revoked or expired; hashes do not protect the running host. |
| Forged respondent identity | Server-signed HS256 token and pinned algorithm | A leaked shared secret permits forgery; issuer and audience are not checked and expiration is optional. |
| Cross-tenant access | Tenant-scoped queries and request-context adoption rules | Isolation depends on each application query; root can select tenants, and public flows must validate their own access. |
| Resource exhaustion | Per-IP rate limits, body limits and sandbox resource limits | Distributed traffic, proxy IP configuration, large uploads and costly integrations need infrastructure limits. |
| SSRF | Trusted configuration and network egress controls; built-in transcription accepts owned media | Other outbound integrations and redirects remain deployment risks. |
| Malicious submitted code | Opt-in isolated runner and execution limits | Isolation can fail or be misconfigured; externally hosted runners are separate trust boundaries. |
| Webhook forgery or replay | HMAC signatures, HTTPS, delivery IDs | No signature when no secret is configured; receiver must verify and deduplicate. |
| XSS or unsafe content | DTO validation constrains structure | Validation does not sanitize arbitrary rich content; rendering applications need their own output protections. |
| Database or host compromise | Restrict access, protect backups and secrets | Application-level tenant isolation and signatures do not protect against a privileged host attacker. |

Report suspected vulnerabilities privately to the repository maintainers through GitHub's private security reporting if available; avoid posting exploits, credentials or sensitive data in a public issue. Include affected versions, a minimal reproduction and impact without exposing real user data.
