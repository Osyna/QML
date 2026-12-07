# Sessions

A session binds a respondent to a questionnaire snapshot and tracks the flow, answers and score. Start one for each attempt, then send its token with subsequent requests. Each start snapshots the questionnaire's current content into a content-hashed version, reusing the latest version when unchanged. The session's questions and flow remain pinned to that version; publishing does not freeze settings.

On later requests the service reloads the current questionnaire, including proctoring, quotas, visibility and pass criteria, so changing those settings can affect existing sessions. Availability windows and questionnaire time limits are checked or captured when a session starts; changing them does not recalculate an existing session's deadline.

```mermaid
sequenceDiagram
  participant C as Client
  participant A as QML API
  C->>A: POST /sessions
  A-->>C: token, session view, first question
  loop Each question
    C->>A: PUT draft / POST hint (optional)
    C->>A: POST answer
    A-->>C: result, retry, session view
  end
  C->>A: GET results
  A-->>C: completed results
```

```mermaid
stateDiagram-v2
  [*] --> active: start
  active --> completed: final answer or submit
  active --> expired: deadline reached on access
  completed --> [*]
  expired --> [*]
```

Expiry is evaluated on access, rather than guaranteed to occur exactly at the deadline.


## Start and identity

`POST /sessions` is public and returns 201 with a session view plus `token`. Body:

| Field | Rules |
| --- | --- |
| `questionnaireId` | Required integer. |
| `userId` | Optional string, maximum 255 characters. |
| `userToken` | Optional HS256 JWT; its nonempty `sub` becomes the user ID. Requires server `USER_TOKEN_SECRET`. |
| `metadata` | Optional object, carried into results and webhooks. Do not put secrets in it. |
| `locale` | Optional language tag matching two or three letters followed by optional hyphen-separated 2–8 character alphanumeric subtags. |
| `seed` | Optional integer from 0 to 2147483647; fixes random selection. |
| `timeFactor` | Optional number 1–10; staff only; multiplies time limits. |

When `USER_TOKEN_SECRET` is configured, a non-staff caller claiming `userId` must instead supply a signed `userToken`. Omitting both allows an anonymous session. Keep the returned token secret; the database stores its SHA-256 hash. Send `x-session-token` on respondent routes. Staff API keys can access sessions without that token. Device-locked sessions also require the same `x-qml-device`; see [proctoring](/delivery/proctoring).

```sh
curl -X POST "$API/sessions" -H 'content-type: application/json' \
  -H 'Idempotency-Key: start-unique-001' \
  -d '{"questionnaireId":1,"metadata":{"course":"intro"},"locale":"en"}'
# Save the returned id and token securely, then:
curl "$API/sessions/$ID" -H "x-session-token: $TOKEN"
curl -X POST "$API/sessions/$ID/answer" -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' -d '{"userAnswer":"a","step":0,"attempt":0}'
curl "$API/sessions/$ID/results" -H "x-session-token: $TOKEN"
```

The answer in this example must match the current question. Results are available only after the session closes.

## Respondent routes

| Route | Request and response |
| --- | --- |
| `GET /sessions/:id` | Session token or staff. Returns view; also expires an overdue session. |
| `POST /sessions/:id/answer` | Token or staff; `{userAnswer, step?, attempt?}`. Optional step and attempt are nonnegative integers from the view. Returns 200 `{result, retry, hint?, session}`. |
| `PUT /sessions/:id/draft` | Token or staff; `{userAnswer}`. Returns updated view. |
| `POST /sessions/:id/hint` | Token or staff; returns 200 with the next hint. Hint cost is applied server-side. |
| `POST /sessions/:id/submit` | Token or staff; `{answers:[{questionId,userAnswer?,usedHints?,timeSpent?}]}`, at most 1000 entries. `questionId` is integer, `usedHints` is an integer array, `timeSpent` is nonnegative. Replays answers through the flow and returns results with 200. Missing questions on the evaluated path are skipped; submissions outside that path are ignored. Omitted `timeSpent` defaults to zero during batch replay. |
| `GET /sessions/:id/results` | Token or staff; returns results after completion or expiry; 409 while active. |

The view includes `id`, `questionnaireId`, snapshot `version`, `status`, `step`, `attempt`, `progress`, current `question`, timestamps and, depending on settings, `score`, `draft`, `locale`, `metadata` and `proctoring`. Linear flows include `progress.total`. Results include session and questionnaire identifiers, scores, percentage, `passed`, `pendingReview`, counts, timing and per-question results; display settings can hide result details. See [manual review](/grading/manual-review).

Result visibility settings redact per-question details for respondents. With `showScore: false`, respondent results also omit `totalScore`, `maxScore` and `percentage`; staff requests with an API key still receive them.

## Drafts

A draft is unsent work on the current step, not an answer. Saving replaces the current draft; a subsequent GET returns `draft.userAnswer` and `draft.savedAt` for that step. Answering or batch submitting clears it. Resume with the same session ID and token. Concurrent writes use optimistic locking; on conflict reload before retrying.

## Attempts and limits

`GET /sessions` requires reviewer role and accepts `userId`, `questionnaireId`, `status` (`active`, `completed`, `expired`) and list pagination. `GET /questionnaires/:id/attempts/:userId` requires reviewer and returns attempts, remaining count, next attempt time, aggregate percentage, pass status and session summaries. Aggregation uses `attemptScoring` (`best`, `last`, or `average`; default `best`) for non-active sessions.

Opening and closing times apply to all starts. Non-staff starts require a published questionnaire. For identified respondents, `maxAttempts`, `retakeDelay` in seconds from the most recent start, and `MAX_ACTIVE_SESSIONS` (default 3 per user and questionnaire) restrict starts. Anonymous starts bypass identity-based limits. The active-session cap counts stored active statuses; starting another attempt does not itself expire overdue sessions. Session expiry is the earlier of the questionnaire time limit and closing time. An overdue session is marked expired when accessed; it is not a background timer guarantee.

## Retries and errors

POST requests may carry `Idempotency-Key` (maximum 255 characters). Records are retained for 24 hours and cleaned hourly. The same key, path and request fingerprint replays a successful response with `idempotent-replayed: true`; the fingerprint includes body, API key and session token. Failed requests can be retried. Use a new key for a new operation.

| Code | Cause |
| --- | --- |
| `INVALID_IDEMPOTENCY_KEY` | Key longer than 255 characters. |
| `IDEMPOTENCY_MISMATCH` | Same key and path with a different fingerprint (422). |
| `IDEMPOTENCY_IN_PROGRESS` | Original request has not finished (409). |
| `IDEMPOTENCY_RETRY` | Conflicting record disappeared; retry (409). |
| `USER_TOKEN_REQUIRED` | Non-staff self-declared ID while user tokens are configured (403). |
| `QUESTIONNAIRE_UNAVAILABLE` | Non-staff start on an unpublished questionnaire (409). |
| `QUESTIONNAIRE_NOT_OPEN` / `QUESTIONNAIRE_CLOSED` | Outside the availability window (409). |
| `ATTEMPTS_EXHAUSTED` / `RETAKE_TOO_SOON` | Attempt cap or retake delay (409). |
| `TOO_MANY_SESSIONS` | Identified user has reached active-session cap (429). |
| `QUOTA_FULL` | Applicable survey quota is full (409). |
| `SESSION_EXPIRED` / `SESSION_CLOSED` | Session is no longer answerable. |
| `DEVICE_MISMATCH` | Device or IP lock failed (403). |
| `INVALID_RESPONSE` | Invalid answer or media ownership. |

Validation errors return 400, invalid session tokens 403, missing resources 404, and concurrent modification 409. Start requests have a per-minute throttle configured by `SESSION_RATE_LIMIT`, default 30. Other engine errors and their status mappings are listed in [errors](/reference/errors).

## Worked single-question attempt

The following authoring calls use a staff key. They create an approved question, create a questionnaire and publish its snapshot:

```sh
curl -s "$API/questions" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"type":"MCQ","points":1,"content":{"text":"Choose yes","answers":[{"id":"y","answerText":"Yes","isCorrect":true},{"id":"n","answerText":"No"}]}}'
curl -s "$API/questionnaires" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"name":"Delivery example","type":"PathBased","passPercentage":50,"pool":[{"type":"question","question":1}]}'
curl -s "$API/questionnaires/1/publish" -X POST -H 'x-api-key: root-key'
```

In a fresh local database these calls returned 201, 201 and 200. Starting with `{"questionnaireId":1,"userId":"student"}` returned a 201 view containing a token and the question. After answering `"y"`, the observed response was:

```json
{"result":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":1,"questionnaireId":1,"version":1,"userId":"student","metadata":null,"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":1,"max":1},"attempt":0,"startedAt":"2026-12-07T11:01:52.000Z","completedAt":"2026-12-07T11:01:52.907Z"}}
```

IDs, token and timestamps vary by run. A 200 response does not imply the attempt passed: inspect the final `passed` field in results.

### Common mistakes

Do not use the session token as the long-term user token. Do not retry an answer with a new idempotency key before checking whether the previous answer was applied. A draft does not advance the flow. A completed step response can include a different current question, so use the returned `step` and `attempt` on the next answer.

## Route examples and observed responses

The following captures are from the single-question setup above on a local API at `http://localhost:3501`. Set `API=http://localhost:3501`, `ID=1` and `TOKEN` to the token returned by the start call. IDs, credentials and timestamps change each run; never publish a real session token.

### Start

`POST /sessions` is public. Send JSON fields from the start table above:

```sh
curl -i "$API/sessions" -X POST -H 'content-type: application/json' \
  -H 'Idempotency-Key: demo-1' \
  -d '{"questionnaireId":1,"userId":"student","metadata":{"course":"intro"},"locale":"en"}'
```

Observed 201:

```json
{"token":"660a2ddf-39e3-49b2-a0bd-fc192d98a049","id":1,"questionnaireId":1,"version":1,"userId":"student","metadata":{"course":"intro"},"locale":"en","status":"active","step":0,"progress":{"answered":0,"total":1},"score":{"total":0,"max":0},"attempt":0,"startedAt":"2026-12-07T11:05:16.000Z","question":{"id":1,"type":"MCQ","text":"Choose yes","points":1,"hints":[],"options":[{"id":"y","text":"Yes"},{"id":"n","text":"No"}],"multiple":false}}
```

Repeating the exact request returned the same 201 body and `idempotent-replayed: true`. Changing `userId` while retaining the same key returned 422:

```json
{"statusCode":422,"code":"IDEMPOTENCY_MISMATCH","message":"Idempotency-Key was already used with a different request"}
```

### List

`GET /sessions` requires a reviewer or higher staff key.

| Query | Meaning |
| --- | --- |
| `userId`, `questionnaireId`, `status` | Optional exact filters; status is `active`, `completed` or `expired`. |
| `limit` | Integer 1–500; default 100. |
| `offset` | Nonnegative integer; ignored when `cursor` is provided. |
| `cursor` | Nonnegative last ID for keyset pagination. |

```sh
curl "$API/sessions?userId=student&limit=100" -H 'x-api-key: root-key'
```

Observed 200:

```json
[{"id":1,"questionnaireId":1,"userId":"student","metadata":{"course":"intro"},"versionId":1,"status":"active","totalScore":0,"maxScore":0,"passed":null,"startedAt":"2026-12-07T11:05:16.000Z","completedAt":null}]
```

### Read and save a draft

`GET /sessions/:id` and `PUT /sessions/:id/draft` accept the session token or a staff API key. Both use an integer `id` path parameter; GET has no request body. Draft's optional `userAnswer` may be any JSON value.

```sh
curl "$API/sessions/$ID" -H "x-session-token: $TOKEN"
curl "$API/sessions/$ID/draft" -X PUT -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' -d '{"userAnswer":"y"}'
```

Observed 200 draft response:

```json
{"id":1,"questionnaireId":1,"version":1,"userId":"student","metadata":{"course":"intro"},"locale":"en","status":"active","step":0,"progress":{"answered":0,"total":1},"score":{"total":0,"max":0},"attempt":0,"startedAt":"2026-12-07T11:05:16.000Z","draft":{"userAnswer":"y","savedAt":"2026-12-07T11:05:16.829Z"},"question":{"id":1,"type":"MCQ","text":"Choose yes","points":1,"hints":[],"options":[{"id":"y","text":"Yes"},{"id":"n","text":"No"}],"multiple":false}}
```

The preceding GET returned the same view without `draft` and without the one-time `token`.

### Hint and answer

`POST /sessions/:id/hint` takes no body; `POST /sessions/:id/answer` accepts the following JSON. Both require the token or staff key.

| Answer field | Meaning |
| --- | --- |
| `userAnswer` | Optional JSON value in the shape required by the current question. |
| `step`, `attempt` | Optional nonnegative integers from the current view; detect stale submissions. |

```sh
curl -X POST "$API/sessions/$ID/hint" -H "x-session-token: $TOKEN"
curl -X POST "$API/sessions/$ID/answer" -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' -d '{"userAnswer":"y","step":0,"attempt":0}'
```

The example question has no hints, so hint returned 404:

```json
{"statusCode":404,"code":"NO_HINT","message":"No more hints for this question","issues":[]}
```

Answer returned 200, as shown in the worked attempt above. A stale step or attempt produces `STEP_MISMATCH`; refresh the session before deciding whether to retry.

### Batch submit and results

`POST /sessions/:id/submit` and `GET /sessions/:id/results` require the token or staff key. Submit fields:

| Field | Rule |
| --- | --- |
| `answers` | Required array of at most 1,000 objects, replayed through the flow. |
| `answers[].questionId` | Required integer identifying the expected question. |
| `answers[].userAnswer` | Optional JSON answer. |
| `answers[].usedHints` | Optional integer array. |
| `answers[].timeSpent` | Optional nonnegative number. |

```sh
curl -X POST "$API/sessions/$ID/submit" -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' -d '{"answers":[{"questionId":1,"userAnswer":"y"}]}'
curl "$API/sessions/$ID/results" -H "x-session-token: $TOKEN"
```

For a separate fresh anonymous session, submit returned 200:

```json
{"sessionId":2,"questionnaireId":1,"questionnaireName":"Delivery example","version":1,"userId":null,"metadata":null,"status":"completed","totalScore":1,"maxScore":1,"percentage":100,"passed":true,"pendingReview":0,"message":null,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0,"results":[{"step":0,"questionId":1,"questionText":"Choose yes","userAnswer":["y"],"validationResult":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"correctAnswer":["y"]}],"startedAt":"2026-12-07T11:05:16.000Z","completedAt":"2026-12-07T11:05:16.860Z"}
```

The first session's GET results returned the same shape, with its own ID, user, metadata and times. GET while active returns 409. Do not send both interactive answers and a batch intended for a fresh attempt.
