# Analytics and reporting

Analytics aggregates tenant-scoped session and answer data for a questionnaire. Use reports to compare cohorts or export individual responses; restrict access because free-text responses, user IDs and metadata can contain personal data.

```mermaid
flowchart LR
  A[Sessions and answer records] --> B[Filter by version and dates]
  B --> C[Aggregate metrics]
  B --> D[CSV session rows]
```

| Route | Minimum role | Response |
| --- | --- | --- |
| `GET /questionnaires/:id/analytics` | viewer | 200 JSON aggregate: `totals`, `questions`, `dropOff`. |
| `GET /questionnaires/:id/report` | viewer | 200 JSON aggregate or CSV session rows. |
| `GET /questionnaires/:id/export` | viewer | Questionnaire definition, not respondent data. |
| `GET /questionnaires/:id/attempts/:userId` | reviewer | User attempt history and configured aggregate scoring. |

`analytics` and `report` accept `version` (positive published version number), and `from`/`to` dates filtering session start time inclusively. Dates must begin with `YYYY-MM-DD` and may have a `T`-prefixed time; the result must be parseable. Without `version`, the current questionnaire document is used and sessions are not filtered by version. Report accepts `format=json` (default) or `format=csv`, and JSON report accepts `by=metadata.<field>` where the field uses letters, digits, underscore or hyphen. Missing or null group values use the string key `"null"`, which also merges with a literal string value `"null"`. Invalid version, date, format or group yields 400 (`INVALID_VERSION`, `INVALID_DATE`, `INVALID_FORMAT`, `INVALID_GROUP`); an unknown version gives 404 `VERSION_NOT_FOUND`. CSV exceeding `REPORT_MAX_ROWS` (default 50000) gives 413 `REPORT_TOO_LARGE`.

```sh
curl -sS "$QML_URL/questionnaires/1/analytics?from=2026-01-01" -H "x-api-key: $VIEWER_KEY"
curl -sS "$QML_URL/questionnaires/1/report?by=metadata.cohort" -H "x-api-key: $VIEWER_KEY"
curl -sS "$QML_URL/questionnaires/1/report?format=csv" -H "x-api-key: $VIEWER_KEY" -o report.csv
```
| Parameter | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `id` | integer | required | Existing tenant questionnaire | Selects questionnaire. |
| `version` | integer | unset | Positive published version | Restricts sessions and selects definition. |
| `from`, `to` | date or ISO timestamp | unset | `YYYY-MM-DD`, optionally followed by `T` and a parseable time | Inclusive session start bounds. |
| `format` | string | `json` | Report: `json` or `csv` | Selects output representation. |
| `by` | string | unset | `metadata.` followed by letters, digits, `_`, `-` | Groups JSON report by metadata field. |
| `userId` | string | required for attempts | URL-encoded user ID | Selects user's attempts. |

## Worked example

On a fresh instance, create an MCQ and questionnaire, then complete two sessions and leave one active:

```sh
export QML_URL=http://localhost:3403 ADMIN_KEY=root-key
curl -sS "$QML_URL/questions" -H "x-api-key: $ADMIN_KEY" -H 'content-type: application/json' \
 -d '{"type":"MCQ","content":{"text":"Which?","answers":[{"id":"a","answerText":"A","isCorrect":true},{"id":"b","answerText":"B"}]}}'
curl -sS "$QML_URL/questionnaires" -H "x-api-key: $ADMIN_KEY" -H 'content-type: application/json' \
 -d '{"name":"Integration example","type":"PathBased","passPercentage":50,"pool":[{"type":"question","question":1}]}'
curl -sS "$QML_URL/sessions" -H 'content-type: application/json' -d '{"questionnaireId":1,"userId":"alice","metadata":{"cohort":"A"}}'
# Save the returned token as ALICE_TOKEN; repeat for bob and carol.
curl -sS "$QML_URL/sessions/1/answer" -H "x-session-token: $ALICE_TOKEN" \
 -H 'content-type: application/json' -d '{"userAnswer":"a","step":0}'
curl -sS "$QML_URL/sessions/2/answer" -H "x-session-token: $BOB_TOKEN" \
 -H 'content-type: application/json' -d '{"userAnswer":"b","step":0}'
curl -sS "$QML_URL/questionnaires/1/analytics" -H "x-api-key: $ADMIN_KEY"
curl -sS "$QML_URL/questionnaires/1/report?by=metadata.cohort" -H "x-api-key: $ADMIN_KEY"
curl -sS "$QML_URL/questionnaires/1/report?format=csv" -H "x-api-key: $ADMIN_KEY"
curl -sS "$QML_URL/questionnaires/1/export" -H "x-api-key: $ADMIN_KEY"
curl -sS "$QML_URL/questionnaires/1/attempts/alice" -H "x-api-key: $ADMIN_KEY"
```

The analytics response was:

```json
{"totals":{"sessionsStarted":3,"sessionsCompleted":2,"sessionsExpired":0,"completionRate":0.6666666666666666,"averagePercentage":50,"passRate":0.5,"averageTotalTime":0.0026666666666666666},"questions":[{"questionId":1,"questionText":"Which?","type":"MCQ","responses":2,"pValue":0.5,"discriminationIndex":null,"outcomes":{"correct":1,"incorrect":1},"averageTimeSpent":0.004,"medianTimeSpent":0.004,"distribution":{"a":1,"b":1}}],"dropOff":[{"step":0,"reached":3,"stopped":1}]}
```

The grouped JSON report contains the same overall fields and a `groups` object with an `A` aggregate. The CSV response was:

```csv
sessionId,userId,status,startedAt,completedAt,totalScore,maxScore,percentage,passed,metadata,q1
1,alice,completed,2026-12-07T11:05:16.000Z,2026-12-07T11:05:16.988Z,1,1,100,true,"{""cohort"":""A""}","[""a""]"
2,bob,completed,2026-12-07T11:05:16.000Z,2026-12-07T11:05:16.996Z,0,1,0,false,"{""cohort"":""A""}","[""b""]"
3,carol,active,2026-12-07T11:05:17.000Z,,0,0,,,"{""cohort"":""A""}",
```

The attempt response was:

```json
{"questionnaireId":1,"userId":"alice","scoring":"best","attempts":1,"remaining":null,"nextAttemptAt":null,"percentage":100,"passed":true,"sessions":[{"id":1,"status":"completed","totalScore":1,"maxScore":1,"passed":true,"startedAt":"2026-12-07T11:05:16.000Z","completedAt":"2026-12-07T11:05:16.988Z"}]}
```

Export returned the QML definition with `qml`, `questionnaire`, and `questions`, not these sessions. Successful calls above returned 200; unknown questionnaire or version returns 404, malformed IDs and invalid filters return 400, unauthenticated requests 401, and insufficient role 403. CSV over the configured row limit returns 413.


A JSON aggregate has this shape (question arrays depend on the definition):

```json
{"totals":{"sessionsStarted":0,"sessionsCompleted":0,"sessionsExpired":0,"completionRate":null,"averagePercentage":null,"passRate":null,"averageTotalTime":null},"questions":[],"dropOff":[]}
```

## Metric definitions

- Completion rate is completed sessions divided by started sessions. Average percentage uses completed sessions with positive maximum score. Pass rate uses completed sessions with non-null pass state. Average total time sums recorded step times per session and averages across all selected sessions.
- Per-question `responses` counts answer records belonging to selected sessions. `pValue` is the mean score/maxScore for records with positive maximum. Discrimination is the upper group's mean ratio minus the lower group's; groups are the top and bottom 27% of completed sessions with positive maximum scores, rounded up. It requires at least ten completed sessions overall and scored answers in both groups.
- `outcomes` counts outcomes; time statistics include non-null answer times. Choice distributions count each selected value. Scale questions expose a numeric mean; free text exposes an `answers` array. NPS uses integer 0–10 values, promoters 9–10, passives 7–8, detractors 0–6, and score `100 * (promoters - detractors) / count`.
- `dropOff` records `step`, `reached` and `stopped`; sessions whose status is not `completed`, including expired sessions, count as stopped at their next step. Empty denominators yield null.

CSV contains session identity, status, timestamps, score, percentage, pass state, metadata, and one `q<key>` response column per question. CSV quoting protects delimiters, not spreadsheet formula execution: treat exported data as untrusted when opening it in a spreadsheet. Questionnaire export supports `qml`, `gift`, `csv`, and `qti`; some formats can omit unsupported questions, reported in `x-qml-skipped`. See [import and export](/authoring/import-export).
