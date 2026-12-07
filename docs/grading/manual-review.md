# Manual review

Manual checks and unavailable automatic graders can leave an answer `pending`. A reviewer awards points later; a questionnaire with a [moderation policy](/grading/moderation) instead requires its moderation workflow.

```mermaid
stateDiagram-v2
  [*] --> pending: Manual or unavailable grader
  pending --> incorrect: score 0
  pending --> partial: score between 0 and maximum
  pending --> correct: maximum score
  incorrect --> partial: revised review
  partial --> correct: revised review
  correct --> incorrect: revised review
```

Review is not restricted to pending answers. A review replaces the stored result and may be revised again. Session answers use the question snapshot captured when the session started.

## Find answers

`GET /answers` requires a reviewer key and returns a tenant-scoped array ordered by descending ID. `GET /answers/:id` requires a viewer key or higher and returns one answer. A missing answer is 404.

| Query field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `outcome` | string | omitted | `correct`, `incorrect`, `partial`, `recorded`, `pending`, `timeout`, `skipped` | Filter by outcome |
| `userId` | string | omitted | Exact match | Filter respondent |
| `questionId` | integer | omitted | Integer | Filter question |
| `questionnaireId` | integer | omitted | Integer | Filter questionnaire |
| `sessionId` | integer | omitted | Integer | Filter session |
| `limit` | integer | 100 | 1–500 | Maximum returned |
| `offset` | integer | 0 | At least 0 | Skip rows unless cursor is present |
| `cursor` | integer | omitted | At least 0 | Return IDs less than cursor; overrides offset |

```sh
curl -sS "$QML_URL/answers?outcome=pending&limit=100" -H "x-api-key: $REVIEWER_KEY"
curl -sS "$QML_URL/answers/1" -H "x-api-key: $VIEWER_KEY"
```

In a local run both calls returned the following answer, the first wrapped in an array:

```json
{"tenantId":"default","id":1,"questionId":1,"questionnaireId":1,"sessionId":1,"userId":"learner","userAnswer":"Objects attract.","validationResult":{"outcome":"pending","isCorrect":false,"score":0,"maxScore":10,"percentage":0,"feedback":"This answer requires manual review","hintCost":0,"usedHints":[]},"outcome":"pending","score":0,"usedHints":[],"timeSpent":0.006,"submittedAt":"2026-12-07T11:05:14.000Z"}
```

## Submit a standalone answer

`POST /answers` is public and grades one question outside a session. It returns 201 with the saved answer. It does not create or update a session; a variant question uses its first variant.

| Body field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `questionId` | integer | required | Existing question | Question to grade |
| `questionnaireId` | integer | omitted | Integer | Associates answer with a questionnaire |
| `userId` | string | omitted | String | Identifies respondent |
| `userAnswer` | JSON | omitted | Shape depends on question | Response to grade |
| `usedHints` | integer array | omitted | Integer elements | Hints considered by grader |
| `timeSpent` | number | omitted | Nonnegative | Recorded time |

```sh
curl -sS -X POST "$QML_URL/answers" -H 'content-type: application/json' \
  -d '{"questionId":1,"userAnswer":"Gravity pulls."}'
```

Observed 201:

```json
{"questionId":1,"userAnswer":"Gravity pulls.","validationResult":{"outcome":"pending","isCorrect":false,"score":0,"maxScore":10,"percentage":0,"feedback":"This answer requires manual review","hintCost":0,"usedHints":[]},"outcome":"pending","score":0,"usedHints":[],"tenantId":"default","questionnaireId":null,"sessionId":null,"userId":null,"timeSpent":null,"id":2,"submittedAt":"2026-12-07T11:05:14.000Z"}
```

The endpoint returns 400 for invalid input and 404 for an unavailable question. Include `questionnaireId` when its moderation policy must govern subsequent review.

## Award points

`PATCH /answers/:id/review` requires a reviewer key and returns the updated answer with 200.

| Body field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `score` | number | omitted | Nonnegative, no greater than question maximum | Total points |
| `criteria` | object | omitted | Known rubric IDs mapped to points between zero and each maximum | Sum criterion points; omitted criteria contribute zero |
| `feedback` | string | omitted | String | Reviewer feedback |

Provide a score or rubric criteria. Direct review gives `criteria` precedence if both are supplied; moderation requires exactly one. For example, `{"criteria":{"reasoning":4,"accuracy":3},"feedback":"Good reasoning"}` awards seven points if those rubric criteria allow the values. Rubric IDs must be unique, points positive, and explicit question points must match the rubric total.

```sh
curl -sS -X PATCH "$QML_URL/answers/1/review" \
  -H "x-api-key: $REVIEWER_KEY" -H 'content-type: application/json' \
  -d '{"score":7,"feedback":"Good start"}'
```

Observed 200 after the session answer above:

```json
{"tenantId":"default","id":1,"questionId":1,"questionnaireId":1,"sessionId":1,"userId":"learner","userAnswer":"Objects attract.","validationResult":{"outcome":"partial","isCorrect":false,"score":7,"maxScore":10,"percentage":70,"feedback":"Good start","hintCost":0,"usedHints":[],"details":{"reviewed":true,"previous":"pending"}},"outcome":"partial","score":7,"usedHints":[],"timeSpent":0.006,"submittedAt":"2026-12-07T11:05:14.000Z"}
```

| Status | Error | Cause |
| --- | --- | --- |
| 400 | validation error or `INVALID_RESPONSE` | Invalid field, rubric criterion or score |
| 401/403 | authentication or authorization error | Missing or insufficient key |
| 404 | not found | Answer or its question is unavailable |
| 409 | `MODERATION_REQUIRED` | Questionnaire has a moderation policy |

## Complete session example

On a fresh local database, create a 10-point manual question and questionnaire, then start and answer a session. The root key is for local development; use scoped keys in production.

```sh
export QML_URL=http://localhost:3401
curl -sS -X POST "$QML_URL/questions" -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"type":"Free-Text","points":10,"check":{"method":"Manual"},"content":{"text":"Explain gravity"}}'
curl -sS -X POST "$QML_URL/questionnaires" -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"name":"Review example","type":"Questionnaire","pool":[{"type":"question","question":1}]}'
curl -sS -X POST "$QML_URL/sessions" -H 'content-type: application/json' \
  -d '{"questionnaireId":1,"userId":"learner"}'
# Save the returned token as TOKEN.
curl -sS -X POST "$QML_URL/sessions/1/answer" -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' -d '{"userAnswer":"Objects attract."}'
curl -sS "$QML_URL/sessions/1/results" -H "x-session-token: $TOKEN"
# Apply the review shown above, then fetch results again.
curl -sS "$QML_URL/sessions/1/results" -H "x-session-token: $TOKEN"
```

Observed results before review had `totalScore: 0`, `maxScore: 10`, `percentage: 0`, `passed: null`, and `pendingReview: 1`. After review:

```json
{"sessionId":1,"questionnaireId":1,"questionnaireName":"Review example","version":1,"userId":"learner","metadata":null,"status":"completed","totalScore":7,"maxScore":10,"percentage":70,"passed":null,"pendingReview":0,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.006,"results":[{"step":0,"questionId":1,"questionText":"Explain gravity","userAnswer":"Objects attract.","validationResult":{"outcome":"partial","isCorrect":false,"score":7,"maxScore":10,"percentage":70,"feedback":"Good start","hintCost":0,"usedHints":[],"details":{"reviewed":true,"previous":"pending"}}}],"startedAt":"2026-12-07T11:05:14.000Z","completedAt":"2026-12-07T11:05:14.342Z"}
```

The answer, session step and recalculated totals and pass state, and an `answer.reviewed` outbox event are saved in one transaction. Review does not emit another `session.completed`; consumers must handle review events separately. `passed` above is null because this questionnaire has no pass threshold. See [sessions](/delivery/sessions) and [webhook events](/reference/webhook-events).

::: warning Privacy
Answers and feedback contain respondent data. Restrict key access and avoid exposing review queues or exports to respondents.
:::
