# Webhooks and the outbox

QML queues webhook deliveries in the same database transaction as the change, then sends them asynchronously. Configure a receiver for [event payloads](/reference/webhook-events). Delivery is **at least once**, not exactly once: the receiver can process a request before QML records its success. Deduplicate using `x-qml-delivery`, and commit the delivery ID with the receiver's side effects.

```mermaid
stateDiagram-v2
  [*] --> Pending: transaction commits
  Pending --> Delivered: receiver returns 2xx
  Pending --> Pending: retryable failure
  Pending --> Dead: permanent or exhausted
  Dead --> Pending: administrator retries
```

```mermaid
sequenceDiagram
  participant API
  participant DB as Database
  participant Worker
  participant Receiver
  API->>DB: Save change and target-specific outbox rows in one transaction
  DB-->>Worker: Claim due row with lease
  Worker->>Receiver: POST signed JSON and delivery ID
  Receiver-->>Worker: HTTP status
  Worker->>DB: Mark delivered or schedule retry
```

## Configuration

| Name | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `WEBHOOK_URL` | URL | unset | HTTP(S), reachable from the API; requires `WEBHOOK_SECRET` | Enables the global receiver. |
| `WEBHOOK_SECRET` | string | unset | Comma-separated entries, each at least 16 characters after trimming | One signature per secret. |
| `webhookUrl` | URL | unset | Tenant setting | Overrides global URL and global secrets. |
| `webhookSecret` | string | unset | 16–256 characters | Signs tenant deliveries. |
| `OUTBOX_POLL_MS` | integer | 1000 | Nonnegative milliseconds | Poll interval. |
| `OUTBOX_RETENTION_DAYS` | integer | 7 | Nonnegative days | Retention of delivered rows; cleanup runs at most hourly. |

For example, a root operator can configure a tenant using `PATCH /tenants/:id`:

```sh
curl -sS -X PATCH "$QML_URL/tenants/acme" \
  -H "x-api-key: $ROOT_KEY" -H 'content-type: application/json' \
  -d '{"webhookUrl":"https://receiver.example/events","webhookSecret":"replace-with-a-long-secret"}'
```

The endpoint and signing keys are resolved at delivery time, not frozen in the outbox row. A configuration change therefore affects queued retries. If no endpoint is configured at event creation, no webhook row is created.

| Header | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `content-type` | string | `application/json` | JSON POST | Identifies payload. |
| `x-qml-event` | string | — | Known event name | Identifies event. |
| `x-qml-delivery` | UUID | — | Stable for the outbox row | Receiver deduplication key. |
| `x-qml-signature` | string | absent | Comma-separated `sha256=` HMACs | Authenticates exact body bytes. |

Return 2xx only after durable processing. Store the delivery ID atomically with side effects; if the same ID arrives again, return 2xx without applying them twice. Distinct targets have different IDs, and a manual retry retains its original ID.

## Configure

`WEBHOOK_URL` requires `WEBHOOK_SECRET` at startup. `WEBHOOK_SECRET` is a comma-separated list of HMAC secrets, each at least 16 characters after trimming. A tenant-specific `webhookUrl` overrides the global URL and uses that tenant's secrets, not global secrets. Tenant webhook secrets are 16–256 characters; a tenant URL without a tenant secret sends unsigned requests, even if a global secret exists. Configure a tenant secret for production.

`POST /tenant/webhook-secret/rotate` requires tenant admin; `POST /tenants/:id/webhook-secret/rotate` requires the root operator. Each returns 201 `{ "secret": "..." }` once. The previous tenant secret remains valid for 24 hours and both signatures are sent while it remains valid. Install the new secret on the receiver before the overlap expires. Global rotation can use multiple comma-separated secrets.

## Verify signatures

The signature is HMAC-SHA256 of the **raw request body**, as lowercase hex. `x-qml-signature` contains comma-separated `sha256=<hex>` entries. Verify against each accepted secret before parsing JSON, use constant-time comparison, and reject missing signatures. An example in Node with `raw` as a `Buffer`:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
function verify(raw, header, secrets) {
  const signatures = (header || '').split(',').map(s => s.trim());
  return secrets.some(secret => {
    const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex'));
    return signatures.some(value => {
      const actual = Buffer.from(value);
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    });
  });
}
```

```python
import hashlib, hmac

def verify(raw: bytes, header: str, secrets: list[str]) -> bool:
    signatures = [s.strip() for s in (header or '').split(',')]
    return any(hmac.compare_digest(s, 'sha256=' + hmac.new(
        secret.encode(), raw, hashlib.sha256).hexdigest())
        for secret in secrets for s in signatures)
```

HMAC authenticates content, not freshness: deduplication remains necessary. Limit request size and avoid logging payloads or secrets.

## Inspect and retry

| Route | Authorization | Behavior |
| --- | --- | --- |
| `GET /outbox` | admin | 200 array, newest first; optional `status=pending\|delivered\|dead`, `limit` 1–500 (default 100). |
| `POST /outbox/:id/retry` | admin | 200 row; requeues pending or dead events, leaves delivered events unchanged; 404 if missing. |

```sh
curl -sS "$QML_URL/outbox?status=dead" -H "x-api-key: $ADMIN_KEY"
curl -sS -X POST "$QML_URL/outbox/42/retry" -H "x-api-key: $ADMIN_KEY"
```

Both routes require an admin API key and are scoped to its tenant. The list returns 200 with an array, including `[]` when no rows match; an invalid status or limit returns 400. The shared `offset` and `cursor` parameters are validated but ignored by this list. Retry returns 200 with the full row, 404 when the ID is absent, and 400 for a non-integer ID. Authentication and authorization failures are 401 and 403.

| Parameter | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `status` | string | unset | `pending`, `delivered`, `dead` | Filters rows. |
| `limit` | integer | 100 | 1–500 | Maximum rows, newest first. |
| `id` | integer | required for retry | Existing tenant row | Selects delivery to requeue. |

An observed empty dead queue was `[]`. Retrying an already delivered event returned 200 and retained `"status":"delivered","attempts":1`; it did not send the event again. Inspect `lastError` and `nextAttemptAt` before retrying a failed row.

The complete observed response to `POST /outbox/:id/retry` for an already delivered row was:

```json
{"id":1,"tenantId":"default","target":"webhook","event":"session.completed","delivery":"bc5951ac-767e-4b53-b0a9-8c208abaf437","payload":{"event":"session.completed","createdAt":"2026-12-07T11:05:16.990Z","data":{"sessionId":1,"questionnaireId":1,"questionnaireName":"Integration example","version":1,"userId":"alice","metadata":{"cohort":"A"},"status":"completed","totalScore":1,"maxScore":1,"percentage":100,"passed":true,"pendingReview":0,"message":null,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.005,"results":[{"step":0,"questionId":1,"questionText":"Which?","userAnswer":["a"],"validationResult":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"correctAnswer":["a"]}],"startedAt":"2026-12-07T11:05:16.000Z","completedAt":"2026-12-07T11:05:16.988Z"}},"status":"delivered","attempts":1,"nextAttemptAt":"2026-12-07T11:05:16.990Z","lockedUntil":null,"lastError":null,"createdAt":"2026-12-07T11:05:16.000Z","deliveredAt":"2026-12-07T11:05:17.042Z"}
```

| Failed attempt | Wait until next attempt |
| --- | --- |
| 1 | 5 seconds |
| 2 | 30 seconds |
| 3 | 2 minutes |
| 4 | 10 minutes |
| 5 | 1 hour |
| 6 | 6 hours |
| 7 | 24 hours |
| 8 | Dead; no further automatic retry |


Rows include `id`, `target`, `event`, `delivery`, `payload`, `status`, `attempts`, `nextAttemptAt`, `lastError`, and timestamps. All channels share this queue. `OUTBOX_POLL_MS` defaults to 1000; `OUTBOX_RETENTION_DAYS` defaults to 7 for delivered rows. Workers claim 60-second leases. Webhook requests have a 10-second timeout. Network errors, 408, 429 and 5xx retry after 5 seconds, 30 seconds, 2 minutes, 10 minutes, 1 hour, 6 hours and 24 hours; after the next failed attempt the row is dead. Other non-2xx statuses are permanent. Manual retry preserves attempts, so an exhausted event can become dead again on its next failure.
