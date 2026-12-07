# Moderation and peer review

Moderation collects independent grades for pending answers and either finalizes their average or creates a dispute. A policy applies to the whole questionnaire, including direct review attempts.

```mermaid
stateDiagram-v2
  [*] --> Grading
  Grading --> Finalized: scores agree
  Grading --> Disputed: spread exceeds threshold
  Disputed --> Finalized: independent resolution
```

## Policy and routes

| Route | Authorization | Response |
| --- | --- | --- |
| `GET /questionnaires/:id/moderation` | author | Policy or `null` |
| `PUT /questionnaires/:id/moderation` | author | Saved policy, 200 |
| `GET /review/queue` | reviewer | Available moderated answers |
| `GET /review/disputes` | reviewer | Answers with unresolved disputes |
| `POST /review/answers/:id/grades` | reviewer | 201 `{ "accepted": true }` |
| `POST /review/answers/:id/resolve` | reviewer | 201 and reviewed answer |
| `POST /sessions/:id/peer-reviews` | session token | 201 and an assignment |
| `POST /sessions/:id/peer-reviews/:assignmentId` | session token | 201 `{ "accepted": true }` |

All policy fields are required; there are no defaults.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `graders` | integer | required | 1–5 | Number of staff grades |
| `disagreement` | number or object | required | Nonnegative points, or exactly `{"percent":n}` for 0–100 | Maximum permitted score spread |
| `blind` | boolean | required | Boolean | Hide identity, metadata and existing grades in queues |
| `peer` | object | required | Fields below required | Peer settings |
| `peer.enabled` | boolean | required | Boolean | Select peer instead of staff grading |
| `peer.reviewsPerRespondent` | integer | required | At least 1 | Assignment slots and required peer grades per answer |
| `peer.minCompletedSessions` | integer | required | At least 1 | Minimum completed sessions before assignment |

`GET /questionnaires/:id/moderation` returns 200 with a policy, or an empty response body when none exists. `PUT /questionnaires/:id/moderation` creates or replaces the policy; invalid fields return 400, an unavailable questionnaire 404.

```sh
curl -sS "$QML_URL/questionnaires/2/moderation" -H "x-api-key: $AUTHOR_KEY"
```

In a local run PUT returned 200, and subsequent GET returned the same policy:

```json
{"tenantId":"default","questionnaireId":2,"graders":2,"disagreement":1,"blind":true,"peer":{"enabled":false,"reviewsPerRespondent":1,"minCompletedSessions":2},"id":1}
```

```sh
curl -sS -X PUT "$QML_URL/questionnaires/1/moderation" \
 -H "x-api-key: $AUTHOR_KEY" -H 'content-type: application/json' \
 -d '{"graders":2,"disagreement":2,"blind":true,"peer":{"enabled":false,"reviewsPerRespondent":1,"minCompletedSessions":2}}'
curl -sS "$QML_URL/review/queue" -H "x-api-key: $REVIEWER_KEY"
curl -sS -X POST "$QML_URL/review/answers/42/grades" \
 -H "x-api-key: $REVIEWER_KEY" -H 'content-type: application/json' -d '{"score":6}'
```

A different reviewer can submit `{"score":8}`. The spread is 2, so the final score is 7. A spread strictly greater than the threshold creates a dispute; equality does not. A percentage threshold is calculated against the question's maximum score. Grades use either `score` or `criteria`, plus optional `feedback`; see [manual review](/grading/manual-review). When all graders use criteria, each criterion is averaged; otherwise total scores are averaged. Nonempty feedback is joined with blank lines. Finalization atomically updates the answer, session and outbox. The reviewer who submitted a grade cannot resolve that dispute; another reviewer submits the final score or criteria to the resolve route. Duplicate grades or racing finalization return 409; a missing pending answer or dispute returns 404, and a disallowed grader returns 403.

The service uses a versioned compare-and-swap on moderation state inside a transaction. Competing graders retry up to six times; exhaustion returns 409. Resolution claims the disputed state similarly. Once finalized, the answer is no longer pending and cannot receive another moderation grade.

| Grade body field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `score` | number | omitted | Nonnegative and no greater than maximum; exclusive with `criteria` | Award total points |
| `criteria` | object | omitted | Known rubric IDs and valid point values; exclusive with `score` | Award criterion points |
| `feedback` | string | omitted | String | Save reviewer feedback |

`GET /review/queue` and `GET /review/disputes` require reviewer keys, accept no query parameters, and return 200 arrays ordered by answer ID. The latter includes unresolved peer disputes. Grade and resolve calls require reviewer keys. Grade returns 201 `{"accepted":true}`; resolve returns the reviewed answer with 201.

| Status | Error or message | Cause |
| --- | --- | --- |
| 400 | validation error, `INVALID_RESPONSE`, or `Provide score or criteria` | Invalid grade or both/neither score and criteria |
| 401/403 | authentication or authorization error | Missing or insufficient key |
| 403 | `Wrong grading mode` | Staff grade submitted in peer mode |
| 403 | `A grader cannot resolve their dispute` | Resolving reviewer submitted a grade |
| 404 | `Pending moderated answer not found` or `Dispute not found` | No matching pending answer, policy or unresolved dispute |
| 409 | `Already graded`, `Grading complete`, `Dispute already resolved`, or `Concurrent grading; retry` | Duplicate submission or concurrent finalization |
| 409 | `MODERATION_REQUIRED` | Direct review attempted on a moderated questionnaire |

## Worked staff dispute

This local run continues the [manual-review example](/grading/manual-review) on the same fresh database, where question 1 is the 10-point manual question. Create three distinct reviewer keys, saving each returned `key` once:

```sh
export QML_URL=http://localhost:3401
for n in 1 2 3; do
  curl -sS -X POST "$QML_URL/keys" -H 'x-api-key: root-key' \
    -H 'content-type: application/json' -d "{\"name\":\"reviewer $n\",\"role\":\"reviewer\"}"
done
# Set REVIEWER1_KEY, REVIEWER2_KEY, REVIEWER3_KEY from those responses.
curl -sS -X POST "$QML_URL/questionnaires" -H 'x-api-key: root-key' \
  -H 'content-type: application/json' \
  -d '{"name":"Moderated","type":"Questionnaire","pool":[{"type":"question","question":1}]}'
curl -sS -X PUT "$QML_URL/questionnaires/2/moderation" -H 'x-api-key: root-key' \
  -H 'content-type: application/json' \
  -d '{"graders":2,"disagreement":1,"blind":true,"peer":{"enabled":false,"reviewsPerRespondent":1,"minCompletedSessions":2}}'
curl -sS -X POST "$QML_URL/sessions" -H 'content-type: application/json' \
  -d '{"questionnaireId":2,"userId":"bob"}'
# Save the returned session token as BOB_TOKEN.
curl -sS -X POST "$QML_URL/sessions/2/answer" -H "x-session-token: $BOB_TOKEN" \
  -H 'content-type: application/json' -d '{"userAnswer":"Response bob"}'
curl -sS "$QML_URL/review/queue" -H "x-api-key: $REVIEWER1_KEY"
curl -sS -X POST "$QML_URL/review/answers/3/grades" -H "x-api-key: $REVIEWER1_KEY" \
  -H 'content-type: application/json' -d '{"score":1}'
curl -sS -X POST "$QML_URL/review/answers/3/grades" -H "x-api-key: $REVIEWER2_KEY" \
  -H 'content-type: application/json' -d '{"score":9}'
curl -sS "$QML_URL/review/disputes" -H "x-api-key: $REVIEWER3_KEY"
curl -sS -X POST "$QML_URL/review/answers/3/resolve" -H "x-api-key: $REVIEWER3_KEY" \
  -H 'content-type: application/json' -d '{"score":5,"feedback":"Resolved"}'
curl -sS "$QML_URL/sessions/2/results" -H "x-session-token: $BOB_TOKEN"
```

The queue and later the dispute listing each returned 200 with this blind entry:

```json
[{"answerId":3,"questionnaireId":2,"questionText":"Explain gravity","userAnswer":"Response bob"}]
```

Both grades returned 201 `{"accepted":true}`. Their spread of 8 exceeds the threshold of 1. Resolving with reviewer 1 returned 403 `{"message":"A grader cannot resolve their dispute","error":"Forbidden","statusCode":403}`. Reviewer 3 received 201:

```json
{"tenantId":"default","id":3,"questionId":1,"questionnaireId":2,"sessionId":2,"userId":"bob","userAnswer":"Response bob","validationResult":{"outcome":"partial","isCorrect":false,"score":5,"maxScore":10,"percentage":50,"feedback":"Resolved","hintCost":0,"usedHints":[],"details":{"reviewed":true,"previous":"pending"}},"outcome":"partial","score":5,"usedHints":[],"timeSpent":0.003,"submittedAt":"2026-12-07T11:05:25.000Z"}
```

Session results returned score 5 of 10 and `pendingReview: 0`. A direct review attempt before grading returned 409:

```json
{"statusCode":409,"code":"MODERATION_REQUIRED","message":"Answers of this questionnaire are graded through /review"}
```

Blind queue items omit `userId`, session `metadata`, and existing `grades`; they still contain the response, which itself may identify its author. The ordinary queue excludes peer-mode answers and answers already graded by that reviewer. Direct `PATCH /answers/:id/review` returns 409 `MODERATION_REQUIRED` for moderated questionnaires.

## Peer assignments

A completed session with its `x-session-token` can request an assignment once at least `minCompletedSessions` sessions of the questionnaire have completed. Existing outstanding assignments are returned again. Candidates are pending answers from other completed sessions, excluding the same session and, when present, the same user ID. Already assigned answers are excluded for that reviewer. The least-assigned answer is selected first, breaking ties by answer ID; unique slots cap assignments per answer at `reviewsPerRespondent`. Slots do not expire in this implementation.

The assignment contains `assignmentId`, `questionText`, `userAnswer`, and optionally `rubric`; it omits identity, but the submitted answer may itself disclose identity. Submit the same review body with the session token. Peer grading uses `reviewsPerRespondent`, not `graders`, as the required count and follows the same disagreement and finalization rules. An incomplete session or invalid token returns 403, insufficient completed sessions 409, and no available assignment 404. See [sessions](/delivery/sessions).

| Peer request | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `id` | integer path | required | Completed session | Identifies peer reviewer |
| `assignmentId` | integer path | required for submission | Assigned to this session | Selects assignment |
| `x-session-token` | header | required | Valid token for session | Authenticates respondent |
| `score` or `criteria`, `feedback` | JSON body | required for submission | Same rules as staff grade | Records peer grade |

`POST /sessions/:id/peer-reviews` takes no body; `POST /sessions/:id/peer-reviews/:assignmentId` takes the grade body. These routes are public in API-key terms but require the session token. Invalid bodies return 400; absent session or assignment 404; duplicate submissions or concurrent finalization 409.

### Worked peer run

Continuing the same local database, create another questionnaire and enable peer mode. Two completed sessions are required before Alice can review Bob.

```sh
curl -sS -X POST "$QML_URL/questionnaires" -H 'x-api-key: root-key' \
  -H 'content-type: application/json' \
  -d '{"name":"Peer example","type":"Questionnaire","pool":[{"type":"question","question":1}]}'
curl -sS -X PUT "$QML_URL/questionnaires/3/moderation" -H 'x-api-key: root-key' \
  -H 'content-type: application/json' \
  -d '{"graders":2,"disagreement":2,"blind":true,"peer":{"enabled":true,"reviewsPerRespondent":1,"minCompletedSessions":2}}'
curl -sS -X POST "$QML_URL/sessions" -H 'content-type: application/json' \
  -d '{"questionnaireId":3,"userId":"alice"}'
# Save token as ALICE_TOKEN; this session is 3.
curl -sS -X POST "$QML_URL/sessions/3/answer" -H "x-session-token: $ALICE_TOKEN" \
  -H 'content-type: application/json' -d '{"userAnswer":"Response alice"}'
curl -sS -X POST "$QML_URL/sessions" -H 'content-type: application/json' \
  -d '{"questionnaireId":3,"userId":"bob"}'
# Save token as PEER_BOB_TOKEN; this session is 4.
curl -sS -X POST "$QML_URL/sessions/4/answer" -H "x-session-token: $PEER_BOB_TOKEN" \
  -H 'content-type: application/json' -d '{"userAnswer":"Response bob"}'
curl -sS -X POST "$QML_URL/sessions/3/peer-reviews" -H "x-session-token: $ALICE_TOKEN"
curl -sS -X POST "$QML_URL/sessions/3/peer-reviews/1" -H "x-session-token: $ALICE_TOKEN" \
  -H 'content-type: application/json' -d '{"score":8}'
curl -sS "$QML_URL/sessions/4/results" -H "x-session-token: $PEER_BOB_TOKEN"
```

Observed assignment and grade responses, both 201:

```json
{"assignmentId":1,"questionText":"Explain gravity","userAnswer":"Response bob"}
```

```json
{"accepted":true}
```

Bob's results returned 200:

```json
{"sessionId":4,"questionnaireId":3,"questionnaireName":"Peer example","version":1,"userId":"bob","metadata":null,"status":"completed","totalScore":8,"maxScore":10,"percentage":80,"passed":null,"pendingReview":0,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.002,"results":[{"step":0,"questionId":1,"questionText":"Explain gravity","userAnswer":"Response bob","validationResult":{"outcome":"partial","isCorrect":false,"score":8,"maxScore":10,"percentage":80,"feedback":"Partially correct","hintCost":0,"usedHints":[],"details":{"reviewed":true,"previous":"pending"}}}],"startedAt":"2026-12-07T11:05:32.000Z","completedAt":"2026-12-07T11:05:32.203Z"}
```

Keep tokens secret and use returned IDs rather than assuming these example IDs on an existing database. See [webhook events](/reference/webhook-events).
