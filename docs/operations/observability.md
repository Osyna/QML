# Observability

## Health and readiness

`GET /health` is public. It runs `SELECT 1` against the configured database and returns the QML version and whether an evaluator is configured. It does not test the AI provider, Redis, media storage, or outbound delivery. A failed database query fails the request.

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `x-request-id` | header | generated UUID | 1–128 characters matching `[\w.:-]+` | Correlates the response and logs |

```bash
curl -i -H 'x-request-id: health-check-1' http://localhost:3204/health
```

Observed with sql.js and no evaluator, HTTP 200:

```json
{"status":"ok","qml":"1.0","ai":false}
```

The endpoint can also return 429 when rate limited or 500 on a database failure. `ai` indicates configuration, not provider health.

## Metrics

`GET /metrics` returns Prometheus text exposition, not JSON. A valid staff key is required unless `METRICS_PUBLIC=true`; an unauthenticated scrape otherwise returns 401. Restrict network access even when using a key.

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `x-api-key` | header | none | valid staff key unless metrics are public | Authorizes the scrape |
| `METRICS_PUBLIC` | environment boolean | `false` | `true` or `false` | Allows anonymous scraping when true |

```bash
curl -i -H 'x-api-key: root-key' http://localhost:3204/metrics
```

Observed HTTP 200 includes `# HELP qml_http_request_duration_seconds HTTP request duration`, followed by Prometheus samples. Values are per process; scrape every replica and aggregate rates rather than assuming a shared registry. Histograms expose the usual `_bucket`, `_sum`, and `_count` series; the bucket series also have the `le` label.

| Metric | Type | Labels | Effect |
| --- | --- | --- | --- |
| `qml_http_request_duration_seconds` | histogram | `method`, `route`, `status` | Request latency in seconds; route is the route pattern or `unmatched` |
| `qml_grade_duration_seconds` | histogram | `type`, `outcome` | Time to grade a response |
| `qml_ai_failures_total` | counter | `reason` | Failed or short-circuited AI evaluator calls |
| `qml_outbox_deliveries_total` | counter | `target`, `result` | Delivery outcomes: `delivered`, `retry`, or `dead` |
| `qml_sessions_closed_total` | counter | `status` | Completed or expired sessions |

The registry also collects prom-client's default Node.js and process metrics; their exact set depends on the runtime and library version. Counters reset on process restart.

Suggested alerts: sustained HTTP 5xx rates and high histogram p95 latency; increasing AI failures by reason; and any sustained outbox `dead` or `retry` rate by target. Monitor pending age separately through the outbox or database: there is no backlog gauge in this registry. Choose thresholds from your own baseline and service objectives.

## Outbox monitoring

`GET /outbox` requires an admin key and lists the current tenant's events, newest first. It returns 200, 400 for invalid query values, 401 without a valid key, and 403 for insufficient role.

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `x-api-key` | header | none | admin role | Selects and authorizes tenant |
| `status` | query string | all | `pending`, `delivered`, `dead` | Filters status |
| `limit` | query integer | 100 | 1–500 | Maximum rows |
| `offset`, `cursor` | query integer | unset | non-negative | Accepted by validation but not applied by this endpoint |

```bash
curl -H 'x-api-key: root-key' 'http://localhost:3204/outbox?status=dead&limit=100'
```

Observed HTTP 200 on an empty tenant:

```json
[]
```

Rows include `id`, `tenantId`, `target`, `event`, `delivery`, `payload`, `status`, `attempts`, `nextAttemptAt`, `lockedUntil`, `lastError`, `createdAt`, and `deliveredAt`. Payloads can contain sensitive data; restrict access. `lastError` is truncated to 1,000 characters. Delivered rows are retained for `OUTBOX_RETENTION_DAYS` (default 7); this list is not a permanent audit log.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> delivered: success
  pending --> pending: retryable failure
  pending --> dead: permanent failure or retries exhausted
  dead --> pending: admin retry
```

## Logs and correlation

`LOG_FORMAT=json` selects one JSON object per log line; text is the default. Access logging runs unless `LOG_REQUESTS=false` or `NODE_ENV=test`. An actual access line:

```json
{"time":"2026-12-07T11:04:25.287Z","level":"log","context":"HTTP","requestId":"e72d389c-e027-4a6a-8221-e87aa7349f26","tenantId":"default","msg":"request","method":"GET","path":"/metrics","status":200,"ms":2.150186}
```

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `time`, `level`, `context` | string | context can be absent | ISO timestamp for `time` | Log timestamp, severity and source |
| `requestId` | string | absent outside request context | accepted header or UUID | Correlates a request |
| `tenantId` | string | absent for anonymous requests | present when a staff role is set | Identifies staff request tenant |
| `msg`, `method`, `path`, `status`, `ms` | string, string, string, number, number | access log only | `path` excludes the query string | Records request and elapsed milliseconds |

An incoming `x-request-id` matching `^[\w.:-]{1,128}$` is reused; otherwise a UUID is generated. The value is returned in `x-request-id`, exposed through CORS and attached to request-context logs. It is not a promise of propagation to external providers. Do not put secrets or personal data in request IDs or paths.

See [configuration](/operations/configuration), [troubleshooting](/operations/troubleshooting), and [errors](/reference/errors).
