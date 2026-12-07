# Surveys, piping and quotas

Omit `userId` and `userToken` when starting an anonymous [session](/delivery/sessions). The returned session token still protects responses; keep it secret. An anonymous session can nevertheless contain identifying answers or metadata. IP addresses and operational logs can also identify respondents, so do not promise anonymity solely because no user ID was supplied.

## Piping answers

Question content is instantiated and localized before templates are evaluated. Paths and expressions can use previously collected session state:

```text
Hello {{vars.name}}. You selected {{labels.7}} in {{metadata.city}}.
You supplied {{= len(answers.7)}} selections.
```

| Scope | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `answers` | object | empty | Keyed by question ID | Prior response values. |
| `labels` | object | empty | Keyed by question ID | Selected option text; multiple labels are joined with commas. |
| `vars` | object | empty | Defined by flow | Flow variables. |
| `metadata` | object | empty | Supplied at session start | Integrator context. |
| `{{= expr}}` | expression | none | Expression syntax | Evaluates an expression instead of a path. |

Arrays interpolate as comma-separated values and missing values as empty strings. Variant variables belong to question instantiation, not the flow's `vars`. Do not pipe sensitive information into questions displayed to another person. See [expressions](/authoring/expressions).

## Quotas

Add `quotas` to a questionnaire; its array has at most 100 entries.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `name` | string | required | Unique; matches `^[A-Za-z_][A-Za-z0-9_]*$` | Identifies the quota and flow state. |
| `limit` | integer | required | At least 1 | Full when completed matching sessions reach this count. |
| `when` | string | absent | Valid expression | Selects matching sessions; absent means all sessions. |

```json
{"quotas":[{"name":"paris","when":"metadata.city == 'Paris'","limit":100}]}
```

At start, QML checks current counts. A full unconditional quota rejects every start; a full conditional quota rejects starts for which `when` evaluates true using only start metadata and quota state. On transition to completed, QML records matching quotas in the same transaction as the session update; expired sessions do not count. At completion the condition uses the session scope, including answers. A condition requiring answers may therefore count a completed response without blocking a future start whose answers do not yet exist.

::: warning Concurrency
Counts are completions, not reservations. Several respondents can start before the quota fills and all complete afterwards, exceeding the limit. Use an external reservation mechanism if a strict cap is required.
:::

Flow conditions can inspect `quotas.paris.full`. Quota state is refreshed when the server loads the session, so it may differ from the state at start. See [flow authoring](/authoring/expressions).

```mermaid
flowchart LR
  Start --> Check{Quota full and matches?}
  Check -- yes --> Reject[409 QUOTA_FULL]
  Check -- no --> Active[Active session]
  Active --> Completed[Completed: count matching quotas]
  Active --> Expired[Expired: no quota count]
```

## Worked example: two completions

The following uses a fresh database and staff authoring key. `POST /sessions` is public; `POST /sessions/:id/answer` requires the session token or staff key. Substitute the returned IDs if your database is not fresh. Session start accepts `questionnaireId`, optional `metadata`, `locale`, `seed`, and identity options; see [start fields](/delivery/sessions#start-and-identity).

```sh
API=http://localhost:3207
curl -s "$API/questions" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' -d '{"type":"MCQ","points":1,"content":{"text":"Choose yes","answers":[{"id":"y","answerText":"Yes","isCorrect":true},{"id":"n","answerText":"No"}]}}'
curl -s "$API/questionnaires" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' -d '{"name":"Survey quota","type":"PathBased","passPercentage":50,"pool":[{"type":"question","question":1}],"quotas":[{"name":"all","limit":2}]}'
curl -s "$API/questionnaires/1/publish" -X POST -H 'x-api-key: root-key'
# Repeat twice, extracting each response's id and token:
curl -s "$API/sessions" -X POST -H 'content-type: application/json' -d '{"questionnaireId":1}'
curl -s "$API/sessions/$ID/answer" -X POST -H "x-session-token: $TOKEN" -H 'content-type: application/json' -d '{"userAnswer":"y"}'
# A third respondent starts after both completions:
curl -s -i "$API/sessions" -X POST -H 'content-type: application/json' -d '{"questionnaireId":1}'
```

Observed first and second starts (201):

```json
{"token":"ff307220-5ba0-4d46-9ffd-ab3d73eba051","id":1,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"status":"active","step":0,"progress":{"answered":0,"total":1},"score":{"total":0,"max":0},"attempt":0,"startedAt":"2026-12-07T11:04:22.000Z","question":{"id":1,"type":"MCQ","text":"Choose yes","points":1,"hints":[],"options":[{"id":"y","text":"Yes"},{"id":"n","text":"No"}],"multiple":false}}
{"token":"d54c1d7e-2bf1-4485-a0c8-e191eac42627","id":2,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"status":"active","step":0,"progress":{"answered":0,"total":1},"score":{"total":0,"max":0},"attempt":0,"startedAt":"2026-12-07T11:04:22.000Z","question":{"id":1,"type":"MCQ","text":"Choose yes","points":1,"hints":[],"options":[{"id":"y","text":"Yes"},{"id":"n","text":"No"}],"multiple":false}}
```

Observed answer responses (200):

```json
{"result":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":1,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":1,"max":1},"attempt":0,"startedAt":"2026-12-07T11:04:22.000Z","completedAt":"2026-12-07T11:04:22.516Z"}}
{"result":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":2,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":1,"max":1},"attempt":0,"startedAt":"2026-12-07T11:04:22.000Z","completedAt":"2026-12-07T11:04:22.524Z"}}
```

The third start returned 409:

```json
{"statusCode":409,"code":"QUOTA_FULL","message":"Quota all is full"}
```

Tokens, IDs, timestamps and timings vary. Never reuse these example tokens. Invalid input returns 400, an unknown questionnaire 404, and a start can also return availability, attempt-limit or rate-limit errors; see [session errors](/delivery/sessions#retries-and-errors).

## Survey reporting

`GET /questionnaires/:id/report` and `GET /questionnaires/:id/analytics` require a viewer key. The report supports `format=csv`; see [analytics and reports](/integrations/analytics) for filters, CSV and interpretation. Reports include response distributions: restrict access and assess disclosure risk before publishing small groups.

| Parameter | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `id` | integer | required | Existing questionnaire | Selects survey. |
| `format` | string | JSON | `csv` for report | Selects CSV attachment. |

```sh
curl -s "$API/questionnaires/1/report" -H 'x-api-key: root-key'
curl -s "$API/questionnaires/1/analytics" -H 'x-api-key: root-key'
```

Both returned 200 with this JSON for the example:

```json
{"totals":{"sessionsStarted":2,"sessionsCompleted":2,"sessionsExpired":0,"completionRate":1,"averagePercentage":100,"passRate":1,"averageTotalTime":0.004},"questions":[{"questionId":1,"questionText":"Choose yes","type":"MCQ","responses":2,"pValue":1,"discriminationIndex":null,"outcomes":{"correct":2},"averageTimeSpent":0.004,"medianTimeSpent":0.004,"distribution":{"y":2}}],"dropOff":[{"step":0,"reached":2,"stopped":0}]}
```

Invalid filters return 400, missing authentication or insufficient role 401/403, and unknown questionnaires 404. See [privacy](/platform/privacy) for retention and deletion.
