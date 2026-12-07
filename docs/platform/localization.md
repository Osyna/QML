# Localization

QML localizes selected engine messages and author-provided question content. These are separate from HTTP content negotiation and from translating the surrounding application. Built-in catalogs are `en`, `fr`, `es`, `de`, and `pt`.

## Choose a language

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `Accept-Language` | HTTP header | absent | Only the first comma-separated item is used, trimmed | Selects catalog text for coded HTTP errors; quality weights are not parsed. |
| `locale` | session-start string | absent | Two or three letters followed by optional hyphen-separated 2–8 character alphanumeric subtags | Stored on the session; selects localized question content and default feedback. |
| `locale` | core message/grade option | absent | Catalog lookup lowercases it | Selects a catalog in embedded core use. |

Lookup tries the entire lowercase locale, its first hyphen-separated language component, English, then the key itself. Thus `fr-CA` can fall back to `fr`. A value such as `fr;q=0.9` is not parsed as a weighted language tag; send `fr` first without a quality suffix if localized errors matter. If the HTTP header is absent, the exception filter keeps the original error message rather than forcing the English catalog.

```mermaid
flowchart TD
  A[Message key and locale] --> B{Exact locale contains key?}
  B -->|yes| F[Use translation]
  B -->|no| C{Language prefix contains key?}
  C -->|yes| F
  C -->|no| D{English contains key?}
  D -->|yes| F
  D -->|no| E[Return key]
```

The filter translates recognized `QmlError` codes and coded HTTP exception messages when a language header is supplied. Ordinary Nest exceptions without a code, including DTO validation errors, retain their original text. The response's code and other fields are not translated. A session's locale does not set the HTTP error header automatically.

### Example: validation is not localized

`POST /sessions` is public. This intentionally invalid request includes an extra property and needs no existing questionnaire.

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `Accept-Language` | header | absent | First comma-separated item | Requests French coded messages. |
| `questionnaireId` | integer | none | Required | Selects the questionnaire. |
| `surprise` | boolean | not allowed | Not a whitelisted DTO field | Causes a validation error. |

```bash
curl -X POST http://localhost:3203/sessions \
  -H 'Content-Type: application/json' \
  -H 'Accept-Language: fr' \
  -d '{"questionnaireId":1,"surprise":true}'
```

Observed HTTP 400:

```json
{"message":["property surprise should not exist"],"error":"Bad Request","statusCode":400}
```

This is a validation error, not a catalog-backed code. Other session-start outcomes include 201 for success, 403 for an invalid identity token, 404 for a missing questionnaire, and 429 for throttling. See [sessions](/delivery/sessions) for the complete request and [errors](/reference/errors) for codes.

## Session content and feedback

Supply `locale` when starting the session; it is persisted with the session and used when preparing localized question content and grading. Add translations to the question's `content.i18n`; choosing a locale does not translate content automatically. Authored feedback or a grader's feedback can override the default outcome message, so translate authored feedback as part of the content. See [questions](/authoring/qml-document) and [sessions](/delivery/sessions).

## Built-in catalog

These are all built-in keys and their English values. The same key set has French, Spanish, German and Portuguese entries. Outcomes describe default feedback; error keys are selected by matching coded errors.

| Key | English text |
| --- | --- |
| `outcome.correct` | Correct answer |
| `outcome.incorrect` | Wrong answer |
| `outcome.partial` | Partially correct |
| `outcome.recorded` | Sent |
| `outcome.pending` | Awaiting review |
| `outcome.timeout` | Time limit exceeded |
| `outcome.skipped` | Skipped |
| `error.INVALID_DEFINITION` | Invalid definition |
| `error.INVALID_RESPONSE` | Invalid response |
| `error.UNKNOWN_TYPE` | Unknown question type |
| `error.SESSION_CLOSED` | Session closed |
| `error.SESSION_EXPIRED` | Session expired |
| `error.STEP_MISMATCH` | Step mismatch |
| `error.NO_HINT` | No hint available |
| `error.QUESTIONNAIRE_UNAVAILABLE` | Questionnaire unavailable |
| `error.QUESTIONNAIRE_NOT_OPEN` | Questionnaire not open |
| `error.QUESTIONNAIRE_CLOSED` | Questionnaire closed |
| `error.ATTEMPTS_EXHAUSTED` | Attempts exhausted |
| `error.RETAKE_TOO_SOON` | Retake too soon |
| `error.TOO_MANY_SESSIONS` | Too many sessions |
| `error.USER_TOKEN_REQUIRED` | User token required |
| `error.IDEMPOTENCY_MISMATCH` | Idempotency key mismatch |
| `error.IDEMPOTENCY_IN_PROGRESS` | Request already in progress |
| `error.QUOTA_FULL` | Quota full |
| `error.DEVICE_MISMATCH` | Device mismatch |
| `error.NOT_ELIGIBLE` | Not eligible |
| `error.AI_UNAVAILABLE` | AI unavailable |
| `error.UPLOAD_INVALID` | Invalid upload |
| `error.UPLOAD_TOO_LARGE` | Upload too large |
| `error.UPLOAD_TYPE_NOT_ALLOWED` | Upload type not allowed |
| `error.UPLOAD_NOT_FOUND` | Upload not found |

## Register a catalog in an embedded core

`registerMessages` merges entries into a lowercased locale, replacing existing entries with the same keys. Registration is in memory, so repeat it in every process and after restarts. An absent key falls back through the normal chain; placeholders such as `{name}` are replaced by supplied parameters and left intact if no parameter exists.

The following runs against the repository's already-built core:

```js
const { registerMessages, message } = require('./dist/core/messages');
registerMessages('nl', { 'outcome.correct': 'Juist' });
console.log(message('outcome.correct', 'nl-NL')); // Juist
console.log(message('outcome.incorrect', 'nl')); // Wrong answer
```

Run `node example.js` from the project root after saving this example there. This affects only that process; it does not remotely change a running API. For embedding the standalone package, import the exported functions from the core package instead. Coordinate catalog changes with the deployment of each API or worker process.
