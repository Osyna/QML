# Webhook events

QML emits `session.completed` and `answer.reviewed`. The outbox creates a separate delivery UUID for each interested target; retries of the same row retain it. See [delivery and signature verification](/integrations/webhooks).

## Envelope and headers

Every webhook is a JSON POST with the following envelope:

| Field | Type | Meaning |
| --- | --- | --- |
| `event` | string | Event name below. |
| `createdAt` | ISO 8601 string | Time the outbox row was created. |
| `delivery` | UUID string | Stable identifier for this delivery row. |
| `data` | object | Event-specific data below. |

Headers are `content-type: application/json`, `x-qml-event` (event name), `x-qml-delivery` (same UUID as `delivery`), and optionally `x-qml-signature` (comma-separated `sha256=<hex>` HMACs over the raw body). Unsigned requests have no signature header.

The following headers were captured from a local receiver for a signed delivery:

```text
content-type: application/json
x-qml-event: session.completed
x-qml-delivery: bc5951ac-767e-4b53-b0a9-8c208abaf437
x-qml-signature: sha256=7ddc768b0021b341b124643663f719bc967bbb68a262b9a3cd4c688bf26fdf79
```

The captured body corresponding to those headers was:

```json
{"event":"session.completed","createdAt":"2026-12-07T11:05:16.990Z","data":{"sessionId":1,"questionnaireId":1,"questionnaireName":"Integration example","version":1,"userId":"alice","metadata":{"cohort":"A"},"status":"completed","totalScore":1,"maxScore":1,"percentage":100,"passed":true,"pendingReview":0,"message":null,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.005,"results":[{"step":0,"questionId":1,"questionText":"Which?","userAnswer":["a"],"validationResult":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"correctAnswer":["a"]}],"startedAt":"2026-12-07T11:05:16.000Z","completedAt":"2026-12-07T11:05:16.988Z"},"delivery":"bc5951ac-767e-4b53-b0a9-8c208abaf437"}
```

The signature covers the exact bytes sent, not a pretty-printed or reserialized version.


## `session.completed`

Sent when an active session changes to a non-active status, including expiration. The full results are included regardless of respondent-facing result visibility settings. It is not resent after a manual review.

| `data` field | Type | Meaning |
| --- | --- | --- |
| `sessionId`, `questionnaireId`, `version` | number | Session, questionnaire and published version. |
| `questionnaireName` | string | Name. |
| `userId` | string or null/omitted | Respondent identifier. |
| `metadata` | object or null/omitted | Integrator-supplied context, potentially including LTI claims. |
| `status` | string | Final session status. |
| `totalScore`, `maxScore`, `percentage` | number | Scores; percentage is rounded to two decimals and zero when maximum is zero. |
| `passed` | boolean or null | Pass state, when determined. |
| `pendingReview` | number | Number awaiting review. |
| `ability` | number or omitted | Adaptive ability, when present. |
| `message` | string, null or omitted | Configured pass/fail text, if applicable. |
| `questionsAnswered`, `totalQuestions`, `totalTimeSpent` | number | Counts and summed step time. |
| `results` | array | Steps with `step`, `questionId`, `questionText`, `userAnswer`, `validationResult`, and, where available, `correctAnswer`. |
| `startedAt`, `completedAt` | ISO date string or null | Session timestamps. |

Each `validationResult` contains `outcome`, `isCorrect`, `score`, `maxScore`, `percentage`, `feedback`, and `hintCost`; other fields depend on the question and grading path. Responses and correct answers may be arbitrary JSON shapes.

```json
{"event":"session.completed","createdAt":"2026-12-07T11:02:05.377Z","data":{"sessionId":1,"questionnaireId":1,"questionnaireName":"Review example","version":1,"userId":"learner","metadata":null,"status":"completed","totalScore":0,"maxScore":10,"percentage":0,"passed":null,"pendingReview":1,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.004,"results":[{"step":0,"questionId":1,"questionText":"Explain gravity","userAnswer":"Objects attract.","validationResult":{"outcome":"pending","isCorrect":false,"score":0,"maxScore":10,"percentage":0,"feedback":"This answer requires manual review","hintCost":0,"usedHints":[]}}],"startedAt":"2026-12-07T11:02:05.000Z","completedAt":"2026-12-07T11:02:05.374Z"},"delivery":"568735b0-c898-45c1-86ea-f549706164d5"}
```

## `answer.reviewed`

The `data` object is the saved answer entity, including `tenantId`, numeric `id` and `questionId`, nullable or optional `questionnaireId`, `sessionId`, `userId`, arbitrary JSON `userAnswer`, `validationResult`, `outcome`, `score`, optional `usedHints`, `timeSpent`, and `submittedAt`. It is emitted for direct review and moderated finalization.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `tenantId` | string | — | Owning tenant | Identifies tenant. |
| `id`, `questionId` | integer | — | Persisted identifiers | Identify answer and question. |
| `questionnaireId`, `sessionId` | integer or null | null | If associated | Identify questionnaire and session. |
| `userId` | string or null | null | If provided | Identifies respondent. |
| `userAnswer` | JSON | — | Depends on question | Contains submitted response. |
| `validationResult` | object | — | Grading result | Contains revised score and feedback. |
| `outcome` | string | — | Grading outcome | Summarizes review. |
| `score` | number | — | Awarded points | Revised answer score. |
| `usedHints` | array | optional | If recorded | Hints used. |
| `timeSpent` | number or null | null | Seconds, if recorded | Time attributed to answer. |
| `submittedAt` | ISO timestamp | — | Server timestamp | Original submission time. |


```json
{"event":"answer.reviewed","createdAt":"2026-12-07T11:02:05.386Z","data":{"tenantId":"default","id":1,"questionId":1,"questionnaireId":1,"sessionId":1,"userId":"learner","userAnswer":"Objects attract.","validationResult":{"outcome":"partial","isCorrect":false,"score":7,"maxScore":10,"percentage":70,"feedback":"Good start","hintCost":0,"usedHints":[],"details":{"reviewed":true,"previous":"pending"}},"outcome":"partial","score":7,"usedHints":[],"timeSpent":0.004,"submittedAt":"2026-12-07T11:02:05.000Z"},"delivery":"4d231c53-864d-4686-b92c-ad3cb96d5b0c"}
```

Both payloads can contain personal data and answer content. Restrict access to delivery logs and receiver storage.
