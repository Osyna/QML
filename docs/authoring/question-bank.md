# Question bank

Questions are tenant-scoped reusable definitions. An author can create and edit them, organize them in pools, and use them in questionnaire flows. See [question types](/authoring/question-types) for content schemas.

## Questions

| Route | Action |
| --- | --- |
| `POST /questions` | Create a question; response includes advisory `duplicates`. |
| `GET /questions` | List questions. |
| `GET /questions/:id` | Retrieve a question. |
| `PATCH /questions/:id` | Update a question. |
| `DELETE /questions/:id` | Delete a question. |
| `GET /questions/:id/duplicates` | Find likely duplicates. |
| `GET /questions/:id/history` | List status changes in order. |
| `GET /questions/:id/stats` | Retrieve usage and item statistics. |
| `POST /questions/:id/status` | Change status; requires reviewer or higher, with additional transition rules below. |

GET routes require viewer or higher; writes require author or higher except the status endpoint, which requires reviewer or higher. See [authentication](/platform/tenants-and-keys) for role hierarchy. List filters are `category`, `difficulty`, `type`, `q`, `tags`, and `status`. Text search normalizes and requires every term as a substring of the search text; comma-separated normalized tags must all match. Pagination uses `limit` (1–500, default 100), `offset` (nonnegative), or `cursor` (last ID, nonnegative); cursor takes precedence over offset. Results are ordered by ascending ID.

```sh
curl "$API/questions" -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
  -d '{"type":"MCQ","content":{"text":"Which is even?","answers":[{"id":"a","answerText":"2","isCorrect":true},{"id":"b","answerText":"3","isCorrect":false}]}}'
curl "$API/questions?q=even&limit=10" -H "x-api-key: $API_KEY"
```

Create returns 201 and a question object; list returns an array. Invalid definitions return 400, missing IDs return 404. Exact duplicate content returns 409 `DUPLICATE_QUESTION`; append `?allowDuplicate=true` on create or patch to bypass the advisory uniqueness check. Concurrent creates can both pass the check. Near-duplicate search compares word sets with Dice similarity `2 * intersection / (size1 + size2)`, threshold 0.85, after selecting at most 500 candidates. It is advisory, not exhaustive.

## Status and statistics

New questions default to `approved`; explicitly pass `"status":"draft"` to start the review workflow. A reviewer-or-higher key can call the status endpoint. The service additionally requires author-or-higher for submission, return, and retirement; approval is the in-review to approved transition. A recorded submitting key cannot approve its own submission. Note is optional and limited to 2,000 characters. Forbidden transitions return 403. Regular PATCH rejects `status`. History records from/to status, key and note.

Statistics include questionnaires that reference the item directly or through a pool, answer count, average time, last answer time, `pValue` and `discrimination`. For completed-session observations, the latest answer per session is correct when score/maxScore >= 0.5. `pValue` is the mean of this binary correctness. Discrimination is Pearson correlation between correctness and session total score, or null when undefined. Counts and time aggregates include answer rows beyond those observations.

## Pools

| Route | Action |
| --- | --- |
| `POST /question-pools` | Create a pool. |
| `GET /question-pools` | List, optionally filtering `category`; same pagination. |
| `GET /question-pools/:id` | Retrieve a pool. |
| `PATCH /question-pools/:id` | Update a pool. |
| `DELETE /question-pools/:id` | Delete a pool. |
| `POST /question-pools/:id/questions` | Add IDs. |
| `DELETE /question-pools/:id/questions` | Remove IDs. |
| `POST /question-pools/:id/calibrate` | Fit item parameters. |

Membership endpoints take `{ "questionIds": [1, 2] }`, a nonempty integer array. Pool creation accepts a `pool` array of question IDs; unknown IDs are rejected. Use pool nodes in [flows](/authoring/flows).

## Calibration

Calibration fits a two-parameter logistic model to each pool item's completed-session observations. It uses binary correctness and standardized session total minus the item's score; a regularized iterative fit produces discrimination `a` and difficulty `b`, stored in each question's `irt`. At least 30 usable responses are required per item. Skipped items report their question ID and response count. Adaptive IRT flows use the stored parameters on later sessions.

## Search fields

| Name | Type | Default | Constraint / effect |
| --- | --- | --- | --- |
| `q` | string | unset | Every normalized term must occur as a substring. |
| `tags` | string | unset | Comma-separated tags, all required. |
| `category` | string | unset | Exact match. |
| `difficulty` | string | unset | Exact match. |
| `type` | string | unset | Exact match. |
| `status` | enum | unset | `draft`, `in-review`, `approved`, `retired`. |
| `limit` | integer | 100 | 1–500 results. |
| `offset` | integer | 0 | Nonnegative offset, ignored with cursor. |
| `cursor` | integer | unset | Nonnegative last ID; return larger IDs. |

### Workflow

```mermaid
stateDiagram-v2
  draft --> in-review: author submits
  in-review --> draft: author returns
  in-review --> approved: reviewer approves
  draft --> retired: author retires
  in-review --> retired: author retires
  approved --> retired: author retires
```

The status endpoint itself requires reviewer access even for transitions additionally restricted to authors. Role ordering therefore matters: use a key that meets both checks. A key that submitted the latest in-review transition cannot approve it.

### Observed empty statistics

For a newly imported question with no answers, `curl -H "x-api-key: $API_KEY" "$API/questions/1/stats"` returned:

```json
{"questionnaires":[{"id":1,"name":"Score example"}],"answersCount":0,"pValue":null,"discrimination":null,"averageTime":null,"lastAnswered":null}
```

`GET /questions/1/duplicates` returned `[]` for that item. Database IDs and referenced questionnaire names depend on the tenant's data.

## Question request fields

| Name | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `type` | string | required | Registered question type | Selects the engine handler. |
| `content` | object | required | Handler-specific valid content and nonempty text | Question text, answers, hints and feedback. |
| `points` | number | unset | Nonnegative | Maximum score; engine defaults to 1 for gradable items. |
| `minChar`, `maxChar` | number | unset | Nonnegative | Handler-specific text limits. |
| `check` | object | unset | Valid engine check configuration | Grading options. |
| `autoHints` | boolean | false | — | Offers hints after incorrect or partial answers. |
| `difficulty` | enum | unset | Valid difficulty | Search and adaptive classification. |
| `category` | string | unset | — | Exact-match classification. |
| `tags` | string array | unset | String elements | Searchable labels. |
| `status` | enum | `approved` | Create accepts `draft` or `approved`; PATCH rejects it | Initial workflow state. |
| `timeLimit` | number | unset | Nonnegative | Question time limit in seconds. |
| `version` | string | unset | — | Author-supplied version. |
| `allowDuplicate` | query string | unset | Literal `true` | Bypass exact-content conflict on create or patch. |

### Duplicate matching

The exact hash is SHA-256 of a JSON array containing normalized type, question text and answer texts in order. Normalization uses Unicode NFKC, lowercase, converts runs of non-letter/non-number characters to spaces, and trims/collapses spaces. Correctness flags, points and tags are not part of this hash, so changing only those does not make an exact duplicate distinct.

Near matching uses the searchable type, text, answer texts and tags. It forms unique space-delimited tokens longer than two characters, considers up to the first 32 to select the rarest matching token, and retrieves at most 500 tenant candidates by that token or matching category. Dice similarity is `2 × shared tokens / (base token count + candidate token count)`; scores at least 0.85 are returned descending. This bounded candidate search is not an exhaustive similarity index. Exact checks are advisory under concurrent writes.

## API examples

These examples were observed against a fresh SQL.js database using a root API key. Replace IDs and timestamps for your installation. GET needs viewer or higher, normal writes need author or higher, and the status route needs reviewer or higher plus the transition-specific rules above. All routes are tenant-scoped. Invalid parameters or definitions produce 400, unauthenticated/insufficient roles 401/403, missing resources 404, and duplicate create/update 409. Successful deletes return 200 with an empty body.

### Create, list, retrieve and edit questions

`POST /questions` accepts the fields above. This request returned 201:

```sh
API=http://localhost:3302
API_KEY=root-key
curl -sS "$API/questions" -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
  -d '{"type":"MCQ","points":2,"content":{"text":"Which is even?","answers":[{"id":"a","answerText":"2","isCorrect":true},{"id":"b","answerText":"3","isCorrect":false}]}}'
```

```json
{"type":"MCQ","points":2,"content":{"text":"Which is even?","answers":[{"id":"a","answerText":"2","isCorrect":true},{"id":"b","answerText":"3","isCorrect":false}]},"tenantId":"default","contentHash":"d1e8956ac2bb9dd75d815d3148751eaa0abab5e40027a70a58e974b6c3e2893b","searchText":"mcq which is even 2 3","minChar":null,"maxChar":null,"check":null,"autoHints":false,"difficulty":null,"category":null,"tags":null,"irt":null,"timeLimit":null,"version":null,"id":1,"status":"approved","createdAt":"2026-12-07T11:04:42.000Z","updatedAt":"2026-12-07T11:04:42.000Z","duplicates":[]}
```

`GET /questions` accepts the search parameters above. Observed 200:

```sh
curl -sS "$API/questions?q=even&limit=10" -H "x-api-key: $API_KEY"
```

```json
[{"tenantId":"default","id":1,"type":"MCQ","minChar":null,"maxChar":null,"check":null,"points":2,"autoHints":false,"difficulty":null,"category":null,"status":"approved","tags":null,"contentHash":"d1e8956ac2bb9dd75d815d3148751eaa0abab5e40027a70a58e974b6c3e2893b","searchText":"mcq which is even 2 3","irt":null,"timeLimit":null,"version":null,"content":{"text":"Which is even?","answers":[{"id":"a","answerText":"2","isCorrect":true},{"id":"b","answerText":"3","isCorrect":false}]},"createdAt":"2026-12-07T11:04:42.000Z","updatedAt":"2026-12-07T11:04:42.000Z"}]
```

`GET /questions/:id` takes an integer ID and returned 200 with the same object as the array element above:

```sh
curl -sS "$API/questions/1" -H "x-api-key: $API_KEY"
```

`PATCH /questions/:id` accepts any create field except `status`, plus `allowDuplicate=true` in the query. Observed 200:

```sh
curl -sS -X PATCH "$API/questions/1" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"category":"math"}'
```

```json
{"tenantId":"default","id":1,"type":"MCQ","minChar":null,"maxChar":null,"check":null,"points":2,"autoHints":false,"difficulty":null,"category":"math","status":"approved","tags":null,"contentHash":"d1e8956ac2bb9dd75d815d3148751eaa0abab5e40027a70a58e974b6c3e2893b","searchText":"mcq which is even 2 3","irt":null,"timeLimit":null,"version":null,"content":{"text":"Which is even?","answers":[{"id":"a","answerText":"2","isCorrect":true},{"id":"b","answerText":"3","isCorrect":false}]},"createdAt":"2026-12-07T11:04:42.000Z","updatedAt":"2026-12-07T11:04:42.000Z"}
```

`GET /questions/:id/duplicates` requires an integer ID and no body. Observed 200:

```sh
curl -sS "$API/questions/1/duplicates" -H "x-api-key: $API_KEY"
# []
```

`GET /questions/:id/stats` requires an integer ID and no body. Observed 200 before the question was used:

```sh
curl -sS "$API/questions/1/stats" -H "x-api-key: $API_KEY"
```

```json
{"questionnaires":[],"answersCount":0,"pValue":null,"discrimination":null,"averageTime":null,"lastAnswered":null}
```

`DELETE /questions/:id` takes an integer ID. The observed response was 200 with an empty body:

```sh
curl -i -X DELETE "$API/questions/1" -H "x-api-key: $API_KEY"
```

### Workflow and history

Create another question with `"status":"draft"` first. `POST /questions/:id/status` requires reviewer or higher; the request fields are:

| Name | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `status` | string | required | `draft`, `in-review`, `approved`, `retired`; transition rules apply | Target state. |
| `note` | string | unset | At most 2,000 characters | Stored in history. |

```sh
curl -sS "$API/questions/2/status" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"status":"in-review","note":"Ready"}'
```

Observed 201:

```json
{"tenantId":"default","id":2,"type":"MCQ","minChar":null,"maxChar":null,"check":null,"points":2,"autoHints":false,"difficulty":null,"category":null,"status":"in-review","tags":null,"contentHash":"d1e8956ac2bb9dd75d815d3148751eaa0abab5e40027a70a58e974b6c3e2893b","searchText":"mcq which is even 2 3","irt":null,"timeLimit":null,"version":null,"content":{"text":"Which is even?","answers":[{"id":"a","answerText":"2","isCorrect":true},{"id":"b","answerText":"3","isCorrect":false}]},"createdAt":"2026-12-07T11:04:58.000Z","updatedAt":"2026-12-07T11:04:58.000Z"}
```

`GET /questions/:id/history` takes an integer ID and no body. Observed 200; `keyId` is null for the root key:

```sh
curl -sS "$API/questions/2/history" -H "x-api-key: $API_KEY"
```

```json
[{"tenantId":"default","id":1,"questionId":2,"fromStatus":"draft","toStatus":"in-review","keyId":null,"note":"Ready","createdAt":"2026-12-07T11:04:58.000Z"}]
```

### Pool fields and endpoints

| Name | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `name` | string | required on create | — | Pool name. |
| `description`, `version`, `category` | string | unset | — | Metadata; category is an exact list filter. |
| `tags` | string array | unset | String elements | Pool labels. |
| `difficulty` | enum | unset | Valid difficulty | Pool metadata. |
| `pool` | integer array | unset | Every distinct ID must exist in the tenant | Replaces membership on PATCH; can be empty. |
| `questionIds` | integer array | required for membership changes | Nonempty | Add or remove IDs. Add validates existence and deduplicates; remove ignores absent IDs. |

`POST /question-pools` returned 201:

```sh
curl -sS "$API/question-pools" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"name":"Math","pool":[1]}'
```

```json
{"name":"Math","pool":[1],"tenantId":"default","description":null,"tags":null,"version":null,"difficulty":null,"category":null,"id":1,"createdAt":"2026-12-07T11:04:42.000Z","updatedAt":"2026-12-07T11:04:42.000Z"}
```

`GET /question-pools` accepts `category`, `limit`, `offset`, and `cursor` with the pagination rules above. Observed 200:

```sh
curl -sS "$API/question-pools" -H "x-api-key: $API_KEY"
```

```json
[{"tenantId":"default","id":1,"name":"Math","description":null,"tags":null,"pool":[1],"version":null,"difficulty":null,"category":null,"createdAt":"2026-12-07T11:04:42.000Z","updatedAt":"2026-12-07T11:04:42.000Z"}]
```

`GET /question-pools/:id` takes an integer ID and returned 200 with the single object in the preceding array:

```sh
curl -sS "$API/question-pools/1" -H "x-api-key: $API_KEY"
```

`PATCH /question-pools/:id` accepts partial pool fields and returned 200:

```sh
curl -sS -X PATCH "$API/question-pools/1" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"description":"Even numbers"}'
```

```json
{"tenantId":"default","id":1,"name":"Math","description":"Even numbers","tags":null,"pool":[1],"version":null,"difficulty":null,"category":null,"createdAt":"2026-12-07T11:04:42.000Z","updatedAt":"2026-12-07T11:04:42.000Z"}
```

`POST /question-pools/:id/questions` takes `questionIds` as above. Adding the existing member returned 201 and the same pool object as the PATCH response:

```sh
curl -sS "$API/question-pools/1/questions" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"questionIds":[1]}'
```

`DELETE /question-pools/:id/questions` takes the same body. Observed 200:

```sh
curl -sS -X DELETE "$API/question-pools/1/questions" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"questionIds":[1]}'
```

```json
{"tenantId":"default","id":1,"name":"Math","description":"Even numbers","tags":null,"pool":[],"version":null,"difficulty":null,"category":null,"createdAt":"2026-12-07T11:04:42.000Z","updatedAt":"2026-12-07T11:04:42.000Z"}
```

`DELETE /question-pools/:id` takes an integer ID and returned 200 with an empty body:

```sh
curl -i -X DELETE "$API/question-pools/1" -H "x-api-key: $API_KEY"
```

### Calibrate a pool

`POST /question-pools/:id/calibrate` takes an integer ID and no body. It is an author-level write. For a pool with one unanswered item, the observed 201 response was:

```sh
curl -sS -X POST "$API/question-pools/1/calibrate" -H "x-api-key: $API_KEY"
```

```json
{"items":[],"skipped":[{"questionId":1,"responses":0}]}
```

In a separate live run, pool 2 contained question 2. Thirty completed one-question sessions alternated correct and incorrect answers. The same call for pool 2 returned:

```json
{"items":[{"questionId":2,"responses":30,"irt":{"a":0.05,"b":0}}],"skipped":[]}
```

The fit uses the latest answer per completed session, excluding answers without a positive maximum or a score (zero scores are usable). Correctness is `score / maxScore >= 0.5`. It standardizes `session total - item score` (using zero when the stored answer score is absent; standard deviation falls back to 1), then performs up to 40 regularized logistic Newton iterations with 0.01 regularization and an early convergence tolerance of `1e-6`. It clamps discrimination `a` to at least 0.05 and sets difficulty `b = -intercept / a`; these values replace the question's stored `irt`. The one-item example has no variation in the remaining total and should not be used as evidence of a well-calibrated item.

| Statistic | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `answersCount` | integer | 0 | All answer rows for the item | Includes rows not used in item analysis. |
| `pValue` | number or null | null | Latest usable answer per completed session | Mean binary correctness. |
| `discrimination` | number or null | null | At least two usable observations and nonzero variance | Pearson correlation of binary correctness with the whole session total, including the item. |
| `averageTime` | number or null | null | SQL average of non-null `timeSpent` across answer rows | Mean time in seconds. |
| `lastAnswered` | timestamp or null | null | All answer rows | Most recent submission timestamp. |
| `questionnaires` | array | `[]` | Current direct or pool references | Referencing questionnaire IDs and names. |
