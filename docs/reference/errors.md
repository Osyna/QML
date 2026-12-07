# Errors

## Response shapes

The HTTP status and JSON shape depend on the exception. `statusCode` is numeric; `message` can be a string or, for DTO validation, an array. A coded error has `code`; an engine error can also have `issues`. Do not assume every error has a code or `error` field. `Accept-Language` can translate coded messages when a translation exists, so branch on code rather than message.

These are actual responses from a local sql.js instance:

### Validation: HTTP 400

```bash
curl -i -X POST http://localhost:3204/questions \
  -H 'x-api-key: root-key' -H 'content-type: application/json' -d '{}'
```

```json
{"message":["type must be a string","content must be an object"],"error":"Bad Request","statusCode":400}
```

### Coded API exception: HTTP 400

```bash
KEY=$(printf '%0256d' 0)
curl -i -X POST http://localhost:3204/questions \
  -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -H "idempotency-key: $KEY" -d '{}'
```

```json
{"statusCode":400,"code":"INVALID_IDEMPOTENCY_KEY","message":"Idempotency-Key is too long"}
```

### Missing resource: HTTP 404

```bash
curl -i -H 'x-api-key: root-key' http://localhost:3204/questions/999
```

```json
{"message":"Question with ID 999 not found","error":"Not Found","statusCode":404}
```

### Throttling: HTTP 429

The following response was observed after exceeding the default request limit:

```json
{"statusCode":429,"message":"ThrottlerException: Too Many Requests"}
```

An application-level active-session limit can also return 429 with `code: "TOO_MANY_SESSIONS"`; inspect the body before retrying.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `statusCode` | integer | none | HTTP status | Classifies the failure |
| `code` | string | absent for uncoded errors | one of the codes below | Machine-readable failure |
| `message` | string or string array | none | may be localized | Human-readable details |
| `issues` | array | absent unless supplied by engine | engine validation details | Helps locate invalid definitions or responses |
| `error` | string | absent for some errors | Nest-generated responses | HTTP error label |

## Coded errors

| Code | HTTP | Meaning and action |
| --- | --- | --- |
| `INVALID_DEFINITION` | 400 | Invalid question or flow; inspect issues and correct the definition. |
| `INVALID_RESPONSE` | 400 | Answer or response is invalid; correct the submitted value. |
| `UNKNOWN_TYPE` | 400 | Question type is unsupported; use a registered type. |
| `SESSION_CLOSED` | 409 | Session is no longer active; start a new session if permitted. |
| `SESSION_EXPIRED` | 409 | Session timed out; start a new session if permitted. |
| `STEP_MISMATCH` | 409 | Submitted step is stale; reload current session state. |
| `NO_HINT` | 404 | No hint available; do not retry without a new state. |
| `QUESTIONNAIRE_UNAVAILABLE` | 409 | Questionnaire is not published for an anonymous respondent; publish it or use an authorized staff preview. |
| `QUESTIONNAIRE_NOT_OPEN` | 409 | Opening time is in the future; wait until it opens. |
| `QUESTIONNAIRE_CLOSED` | 409 | Closing time has passed; contact the author. |
| `ATTEMPTS_EXHAUSTED` | 409 | Attempt limit reached; contact the author. |
| `RETAKE_TOO_SOON` | 409 | Retake delay has not elapsed; wait. |
| `TOO_MANY_SESSIONS` | 429 | Active-session limit reached; finish existing sessions. |
| `USER_TOKEN_REQUIRED` | 403 | Anonymous self-declared user ID is disallowed; send a signed token. |
| `QUOTA_FULL` | 409 | Quota reached; contact the author. |
| `DEVICE_MISMATCH` | 403 | Device or IP does not match the session restriction; use the permitted device/network. |
| `INVALID_IDEMPOTENCY_KEY` | 400 | Invalid idempotency key; supply a valid key. |
| `IDEMPOTENCY_RETRY` | 409 | Idempotency record could not be resolved; retry the request. |
| `IDEMPOTENCY_MISMATCH` | 422 | Key was used for a different request; use a new key. |
| `IDEMPOTENCY_IN_PROGRESS` | 409 | Original request is still running; retry later. |
| `DUPLICATE_QUESTION` | 409 | Duplicate question; use the existing question or change the content. |
| `MODERATION_REQUIRED` | 409 | Review needs moderation; complete the moderation workflow. |
| `NOT_ELIGIBLE` | 409 | Certificate eligibility requirements are not met; inspect session results. |
| `AI_UNAVAILABLE` | 503 | AI generation unavailable; configure or restore the evaluator. |
| `UNSUPPORTED_GENERATION_TYPE` | 400 | Generation type is unsupported; choose a supported type. |
| `AI_INVALID_RESPONSE` | 502 | AI provider returned an invalid response; retry or inspect provider output. |
| `INVALID_VERSION` | 400 | Invalid report version; correct the version. |
| `VERSION_NOT_FOUND` | 404 | Questionnaire version not found; select an existing version. |
| `INVALID_DATE` | 400 | Invalid report date; supply a valid date. |
| `REPORT_TOO_LARGE` | 413 | Report exceeds the row cap; narrow filters or adjust the configured limit. |
| `INVALID_FORMAT` | 400 | Invalid report format; choose a supported format. |
| `INVALID_GROUP` | 400 | Invalid metadata group; correct the group. |

Ordinary 401, 403, 404, 413, 415 and 429 responses can also be uncoded Nest exceptions. See [troubleshooting](/operations/troubleshooting).
