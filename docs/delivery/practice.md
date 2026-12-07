# Spaced repetition

Practice turns incorrect, partial and timed-out answers into review cards. Cards are scoped to a tenant, user, question and deck. A deck is the questionnaire ID, or `null` in API responses for answers without a questionnaire. Use [respondent identity](/platform/user-tokens) to associate sessions and practice with the same user.

```mermaid
flowchart LR
  Session[Identified session with failed answer] --> Sync[Sync answer records]
  Sync --> Due[Due card]
  Due --> Next[Fetch next]
  Next --> Grade[Submit practice answer]
  Grade -->|again| Due
  Grade -->|other scheduled rating| Future[Due in future]
```

## Identity and request fields

All practice routes are public but require `x-qml-user-token`: an HS256 JWT signed with `USER_TOKEN_SECRET` and a nonempty string `sub`. A supplied `tenantId` claim must be a nonempty string that can be adopted in the current request context. Staff may instead supply `userId` in the query with a staff API key. Never expose the signing secret to a browser; mint tokens on your backend. The session token is not a user token.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `x-qml-user-token` | string header | none | Signed HS256 token with nonempty `sub` | Identifies respondent. |
| `userId` | string query | none | Honored only for staff | Selects staff-specified user. |
| `deck` | integer query | all decks | At least 1 | Filters next cards to questionnaire ID. |
| `limit` | integer query | 20 | 1–100 | Maximum cards returned by next. |
| `questionId` | integer body | required | At least 1 | Selects question to answer. |
| `userAnswer` | any defined value | required | Must satisfy question's grading rules | Submitted response. |

The shared query DTO validates `deck` and `limit` on every route even though only next uses them. Missing identity or invalid token returns 401; invalid query or body returns 400. A due card or its question missing on answer returns 404. See [errors](/reference/errors).

## Cards and synchronization

| Field | Type | Initial value | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `userId`, `questionId`, `deck` | string, integer, integer | From answer | Unique per tenant, user, question, deck | Identifies a card; internal deck 0 is returned as `null`. |
| `due` | date | Now | Compared with current time | Earliest review time. |
| `interval` | number | 0 | Days | Scheduling interval. |
| `ease` | number | 2.5 | Minimum 1.3 after review | Interval multiplier. |
| `reps` | integer | 0 | Reset on again | Consecutive scheduled reviews since lapse. |
| `lapses` | integer | 0 | Incremented on again | Count of lapses. |
| `lastReview` | date or null | null | Updated on scheduled review | Helps determine whether a later failed answer makes a card due. |
| `seed` | integer | Random | Changed on scheduled review | Controls question variant for the card. |

`POST /practice/sync` reads at most 500 answer records after the user's cursor, in ID order. It creates cards for `incorrect`, `partial`, and `timeout` outcomes. An existing card becomes due immediately if the failed answer is newer than its last review (or it has never been reviewed) and its due date is in the future. `imported` counts newly created cards, not existing cards made due; repeat while `hasMore` is true. Exactly 500 rows also returns `hasMore: true`, even when the next sync finds no further rows.

`GET /practice/next` returns due cards ordered by due time and card ID. Its entries contain `questionId`, `deck`, `due`, and a presented `question`, not the complete persisted card. Cards whose questions have been deleted are omitted after the limit is applied, so a response can contain fewer than the requested number. The current question is instantiated using the card seed.

`POST /practice/answer` grades the earliest due card for the question across decks, stores an answer record, and returns `result` and `nextDue`. The endpoint has no deck selector: if the same question is due in multiple decks, the earliest card wins. Only `correct`, `partial`, `incorrect`, and `timeout` outcomes update the schedule and seed. Other outcomes leave the card due unchanged.

`GET /practice/stats` returns `due`, `retention` and `streak` across all decks. Retention is correct outcomes divided by all correct, partial, incorrect and timeout answer records for the user, including session and practice answers; it is zero when none exist. Streak is consecutive UTC calendar dates with such answers, starting today if present, otherwise yesterday.

## Scheduling formula

Let `I`, `E`, `R` and `L` be the old interval, ease, repetitions and lapses. Given review time `now`, the scheduler computes:

```text
E' = max(1.3, E + delta)
delta = -0.2 (again), -0.15 (hard), 0 (good), +0.15 (easy)
R' = 0 if again, otherwise R + 1
L' = L + 1 if again, otherwise L
I' = 0 if again
     1 if not again and I = 0
     max(I + 1, round(I * multiplier)) otherwise
multiplier = 1.2 (hard), E' (good), E' * 1.3 (easy)
due' = now + I' * 86400000 milliseconds
lastReview' = now
```

Rounding uses JavaScript `Math.round`. The result-to-rating function chooses `again` for incorrect, timeout or skipped; `hard` for partial or a positive maximum score with score/maxScore below 1; `easy` for correct with supplied time at most five seconds; otherwise `good`. The HTTP answer route supplies no time, so it does not select easy through that timing rule, and it does not schedule skipped outcomes.

## Worked example

This example uses the question and proctored questionnaire from [the device-lock example](/delivery/proctoring#live-mismatch-example), with `USER_TOKEN_SECRET=practice-secret` on the local server. In production generate a short-lived user token on your backend using your real secret, and use TLS. For a local demonstration, generate a token using Node:

```sh
API=http://localhost:3207
USER_TOKEN=$(node -e 'const c=require("crypto"), e=o=>Buffer.from(JSON.stringify(o)).toString("base64url"), d=e({alg:"HS256",typ:"JWT"})+"."+e({sub:"student"}); console.log(d+"."+c.createHmac("sha256","practice-secret").update(d).digest("base64url"))')
curl -s "$API/sessions" -X POST -H 'content-type: application/json' -d "{\"questionnaireId\":2,\"userToken\":\"$USER_TOKEN\"}"
# Extract ID and TOKEN from the session response.
curl -s "$API/sessions/$ID/answer" -X POST -H "x-session-token: $TOKEN" -H 'x-qml-device: practice-device' -H 'content-type: application/json' -d '{"userAnswer":"n"}'
curl -s "$API/practice/sync" -X POST -H "x-qml-user-token: $USER_TOKEN"
curl -s "$API/practice/next?deck=2&limit=10" -H "x-qml-user-token: $USER_TOKEN"
curl -s "$API/practice/answer" -X POST -H "x-qml-user-token: $USER_TOKEN" -H 'content-type: application/json' -d '{"questionId":1,"userAnswer":"y"}'
curl -s "$API/practice/stats" -H "x-qml-user-token: $USER_TOKEN"
```

The session answer returned 200:

```json
{"result":{"outcome":"incorrect","isCorrect":false,"score":0,"maxScore":1,"percentage":0,"feedback":"Wrong answer","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":4,"questionnaireId":2,"version":1,"userId":"student","metadata":null,"proctoring":{"recordEvents":true,"lockDevice":true,"lockIp":true},"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":0,"max":1},"attempt":0,"startedAt":"2026-12-07T11:04:27.000Z","completedAt":"2026-12-07T11:04:27.761Z"}}
```

Sync returned 201:

```json
{"imported":1,"hasMore":false}
```

Next returned 200:

```json
[{"questionId":1,"deck":2,"due":"2026-12-07T11:04:27.764Z","question":{"id":1,"type":"MCQ","text":"Choose yes","points":1,"hints":[],"options":[{"id":"y","text":"Yes"},{"id":"n","text":"No"}],"multiple":false}}]
```

Answer returned 201:

```json
{"result":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"nextDue":"2026-12-08T11:04:27.768Z"}
```

Stats returned 200:

```json
{"due":0,"retention":0.5,"streak":1}
```

IDs and timestamps vary. The next review is one day later because the first successful review starts from interval zero. If next is empty, check identity, tenant, deck, sync cursor and due time before submitting an answer.
