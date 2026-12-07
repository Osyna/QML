# QML documents

A portable QML document contains a questionnaire, its questions, and optionally pools. Import and export use this format; the questionnaire creation API instead takes the questionnaire object itself. See [import and export](/authoring/import-export) and [flows](/authoring/flows).

<!-- qml:questionnaire -->
```json
{
  "qml": "1.0",
  "questionnaire": {"name": "Example", "type": "Questionnaire", "pool": [{"type": "question", "question": "capital"}]},
  "questions": [{"key": "capital", "type": "MCQ", "content": {"text": "Capital of France?", "answers": [{"id": "p", "answerText": "Paris", "isCorrect": true}, {"id": "l", "answerText": "Lyon"}]}}]
}
```

| Document field | Type | Meaning |
| --- | --- | --- |
| `qml` | string | Format version; current exported version is `1.0`. Core document validation does not check this field or enforce a supported version. |
| `questionnaire` | object | Questionnaire fields including required `name` and `type`; `pool` holds flow nodes. |
| `questions` | array | Question definitions, each with a string or numeric `key` referenced by the flow. Keys must be unique after conversion to strings, so `1` and `"1"` collide. |
| `pools` | array, optional | Each has numeric `key`, string `name` and `questions`, an array of question keys. |

## Questionnaire fields

The HTTP DTO requires string `name` and `type` in `Questionnaire`, `Survey`, `RandomQuestions`, `PathBased`. Other fields are optional. `RandomQuestions` wraps the flow in a shuffled group and draws up to `maxQuestions` nodes; without that limit it shuffles all nodes.

| Fields | Type and constraints |
| --- | --- |
| `description`, `version`, `category`, `passText`, `failText`, `feedback` | string |
| `tags` | array of strings |
| `pool` | array of flow nodes |
| `maxQuestions` | number, at least 1 |
| `timeLimit`, `points`, `passPoints` | number, at least 0; time limits are seconds |
| `passPercentage` | number from 0 to 100 |
| `difficulty` | `very-easy`, `easy`, `medium`, `hard`, `very-hard` |
| `status` | `draft`, `published`, `archived` |
| `opensAt`, `closesAt` | date values |
| `maxAttempts` | integer at least 1 |
| `retakeDelay` | integer seconds, at least 0 |
| `attemptScoring` | `best`, `last`, `average` |
| `quotas` | at most 100 objects with identifier `name`, optional expression `when`, integer `limit` at least 1 |
| `proctoring` | object with optional boolean `recordEvents`, `lockDevice`, `lockIp` |
| `showResult`, `showFeedback`, `showTimeLimit`, `showPoints`, `showScore` | boolean, default true |
| `showDifficulty`, `showCategory`, `showTags`, `showTime`, `showPassPercentage`, `showPassPoints` | boolean, default false |

## Question fields

| Field | Type and meaning |
| --- | --- |
| `id` | string or number in the core; portable documents use `key` for references |
| `type` | string naming a registered [question type](/authoring/question-types) |
| `content` | object; nonblank string `text` is required |
| `check` | optional checking configuration below |
| `points` | nonnegative number, default 1 for gradable questions and 0 for recorded responses |
| `autoHints` | boolean, default false |
| `minChar`, `maxChar` | nonnegative numbers; text response length limits |
| `timeLimit` | nonnegative number, seconds |
| `difficulty` | one of the difficulty values above |
| `category` | string |
| `irt` | core shape `{a?: number, b: number, c?: number}`; used in adaptive flows, but not accepted by HTTP import or question creation |

HTTP question creation additionally accepts string `version`, string-array `tags`, and status `draft` or `approved`. Its DTO does not declare `irt`; unknown HTTP fields are rejected, including question-level `irt` in portable-document imports.

### Content

| Field | Shape |
| --- | --- |
| `text`, `multimedia`, `language`, `starter` | strings |
| `i18n` | locale to partial content object; translated answers cannot outnumber original answers |
| `variables` | name to array of numbers/strings or `{min, max, step?}` |
| `tests` | array of `{input: string, output: string, hidden?: boolean, points?: number}` |
| `accept` | string array of accepted media MIME prefixes |
| `maxDuration` | number, seconds |
| `answers` | array of `{answerText: string, id?: string, isCorrect?: boolean, score?: number, media?: string}`; option ID defaults to answer text |
| `hints` | array of `{hintText: string, cost?: number}`; cost is nonnegative |
| `feedback` | object with optional strings `correct`, `incorrect`, `partial` |
| `tags` | string array |
| `multiple`, `shuffle` | booleans |
| `range` | `{min: number, max: number, step?: number, minLabel?: string, maxLabel?: string}` |
| `blanks` | array of arrays of accepted strings |
| `pairs` | array of `{left: string, right: string}` |
| `targets`, `rows`, `columns` | arrays of strings |
| `regions` | array of `{id: string, shape: string, coords: number[], isCorrect?: boolean}`; shape is `circle`, `rect`, or `polygon` |

Circle coordinates are `[cx, cy, r]`, rectangle coordinates `[x, y, width, height]`, and polygons are coordinate pairs. Type-specific constraints are in [question types](/authoring/question-types).

### Checking

`check.method` is `AI`, `Keywords`, `Exact`, `Manual`, `Regex`, or `Similarity`. Other fields are `rubric` (array of `{id, criterion, points, description?}`), `checkType` (`Meaning`, `Sentimental Analysis`, `Custom`), `sensitivity`, `prompt`, `keywords`, `pattern`, `flags`, `caseSensitive`, `tolerance`, `partialCredit`, `threshold`, and `penalty`. Threshold ranges from 0 to 1; the text handler also validates sensitivity in that range. Rubric IDs must be unique, points positive, and explicit question points must equal the rubric total. Regex flags default to `i`; partial credit defaults to true. See [scoring](/authoring/scoring).

## Flow nodes

Nodes have a `type` of `path`, `question`, `break`, `end`, `goto`, `pool`, `group`, `set`, `if`, or `adaptive`. Depending on the type they can carry `question`, `answers`, `label`, `gotoLabel`, `pool`, `pick`, `nodes`, `shuffle`, `set`, `when`, `then`, `else`, `start`, `levels`, `seed`, `model`, `minItems`, `targetSe`, and `irt`. Pool/group `pick` defaults to all; group shuffle defaults to true when `pick` is set. See [flows](/authoring/flows) for node semantics.

## Validation and publishing

`POST /questionnaires/validate` accepts the questionnaire DTO, not the portable document. With API-key authentication enabled, it requires author access and returns HTTP 200 with `{valid, issues}` without saving. DTO failures return HTTP 400. Each issue has `path` and `message`. Flow checking detects malformed nodes and references; portable document validation also reports duplicate question keys, missing pool question keys, and unknown flow question keys. Question validation reports missing text, unknown type, invalid variants, invalid type-specific content, invalid points, thresholds, rubrics, translations and hints. Core document validation is not a full HTTP DTO validation; import additionally checks the HTTP DTOs.

For example:

```sh
curl -sS -X POST http://localhost:3101/questionnaires/validate \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' \
  -d '{"name":"Draft","type":"PathBased","pool":[{"type":"goto","gotoLabel":"missing"}]}'
```

```json
{"valid":false,"issues":[{"path":"pool[0].gotoLabel","message":"unknown label \"missing\""}]}
```

Flow issues include non-object nodes, duplicate or unknown labels, missing `question` or `gotoLabel`, unknown node types, invalid expressions, unexpanded pool nodes, and goto loops without a question. Adaptive nodes require an expanded pool and a positive integer `pick`; invalid models, `minItems`, `targetSe`, or IRT parameters are reported. The service also reports unknown or retired questions, missing pools, duplicate quota names and invalid quota expressions. Missing pools are returned before further flow checks.

Snapshots hash the JSON serialization of the exported document with SHA-256. If the hash matches the latest snapshot, that version is reused; otherwise the version number increments.

Publishing sets the questionnaire status to `published` and creates or reuses a frozen version. Session start also snapshots the current content, so edits made after publication can be included in new sessions without republishing. Existing sessions keep their question snapshot; some questionnaire settings are read from the current record. See [sessions](/delivery/sessions).

## Questionnaire HTTP API

When an operator key is configured, these endpoints use `x-api-key`. Reads require at least `viewer`; writes, including validation, require at least `author`. The operator key acts as admin. Without a configured operator key, requests without a key use open development-mode admin access. Unknown DTO fields are rejected. See [roles](/platform/tenants-and-keys) and the [error reference](/reference/errors).

| Route | Request | Success response |
| --- | --- | --- |
| `GET /questionnaires` | Optional `category`, `limit` (1–500, default 100), `offset` (nonnegative, default 0), and `cursor` (nonnegative; takes precedence over offset) | HTTP 200, array of questionnaire objects ordered by ID. |
| `POST /questionnaires` | Questionnaire fields above; `name` and `type` required | HTTP 201, created questionnaire object including `id`. |
| `GET /questionnaires/:id` | Numeric questionnaire ID | HTTP 200, questionnaire object. |
| `PATCH /questionnaires/:id` | Partial questionnaire fields | HTTP 200, updated questionnaire object. The resulting flow is validated. |
| `DELETE /questionnaires/:id` | Numeric questionnaire ID | HTTP 200, empty response. |
| `POST /questionnaires/:id/publish` | Numeric questionnaire ID | HTTP 200, `{questionnaire, versionId, version}`. |
| `GET /questionnaires/:id/versions` | Numeric questionnaire ID | HTTP 200, array of `{id, version, hash, createdAt}`, newest first. |
| `GET /questionnaires/:id/versions/:version` | Numeric questionnaire ID and version number | HTTP 200, version record containing the frozen document and hash. |

Invalid DTOs or flow definitions return HTTP 400; nonexistent questionnaire or version IDs return HTTP 404. Missing or invalid credentials return HTTP 401, and insufficient role returns HTTP 403. Tenant-scoped lookups do not expose another tenant's questionnaire. For an end-to-end create, publish and session example, see the [quick start](/guide/quickstart).

### Worked CRUD and version requests

The following requests were run in order against an isolated, empty database. Responses are trimmed to selected fields. IDs, hashes and timestamps vary. The empty flow makes this example about the questionnaire API; use a question node to deliver an actual assessment.

Create a questionnaire:

```sh
curl -sS -X POST http://localhost:3101/questionnaires \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' \
  -d '{"name":"Documentation","type":"Questionnaire","pool":[]}'
```

```json
{"name":"Documentation","type":"Questionnaire","pool":[],"id":1,"status":"published"}
```

List and retrieve it:

```sh
curl -sS -X GET http://localhost:3101/questionnaires -H 'x-api-key: root-key'
```

```json
[{"id":1,"name":"Documentation","type":"Questionnaire","pool":[],"status":"published"}]
```

```sh
curl -sS -X GET http://localhost:3101/questionnaires/1 -H 'x-api-key: root-key'
```

```json
{"id":1,"name":"Documentation","type":"Questionnaire","pool":[],"status":"published"}
```

Update the description:

```sh
curl -sS -X PATCH http://localhost:3101/questionnaires/1 \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' \
  -d '{"description":"Example"}'
```

```json
{"id":1,"name":"Documentation","description":"Example","status":"published"}
```

Freeze the current content:

```sh
curl -sS -X POST http://localhost:3101/questionnaires/1/publish \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' -d '{}'
```

```json
{"questionnaire":{"id":1,"name":"Documentation","description":"Example","status":"published"},"versionId":1,"version":1}
```

List and retrieve its version:

```sh
curl -sS -X GET http://localhost:3101/questionnaires/1/versions -H 'x-api-key: root-key'
```

```json
[{"id":1,"version":1,"hash":"d1ebf2f8d3c8f29a152f47438a20ef7614c20dadef9d0de3b788a37550ff36ac","createdAt":"2026-12-07T11:04:07.000Z"}]
```

```sh
curl -sS -X GET http://localhost:3101/questionnaires/1/versions/1 -H 'x-api-key: root-key'
```

```json
{"id":1,"questionnaireId":1,"version":1,"hash":"d1ebf2f8d3c8f29a152f47438a20ef7614c20dadef9d0de3b788a37550ff36ac","document":{"qml":"1.0","questionnaire":{"name":"Documentation","description":"Example","type":"Questionnaire","pool":[]},"questions":[]}}
```

For deletion, create a separate disposable questionnaire first:

```sh
curl -sS -X POST http://localhost:3101/questionnaires \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' \
  -d '{"name":"Disposable","type":"Questionnaire"}'
```

```json
{"id":2,"name":"Disposable","type":"Questionnaire","status":"published"}
```

```sh
curl -sS -X DELETE http://localhost:3101/questionnaires/2 -H 'x-api-key: root-key'
```

The successful delete returned an empty body.
