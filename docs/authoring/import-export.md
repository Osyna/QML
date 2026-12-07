# Import and export

Use portable QML JSON for the most complete round trip. GIFT, CSV and QTI map subsets of the model and can lose flow, scoring or presentation details. Review exported content before using it as an assessment.

## HTTP

`POST /questionnaires/import` accepts `format=qml` (default), `gift`, `csv`, or `qti`; use an author API key. QML takes an `application/json` document; GIFT uses `text/plain`, CSV `text/csv`, and QTI a ZIP sent as `application/zip`. Import validates the document and creates its questions, pools and questionnaire in a transaction. Invalid definitions or formats return 400. Import does not run the question bank's duplicate check, so importing the same content can create duplicate questions.

`GET /questionnaires/:id/export` accepts the same format query and returns JSON, `text/plain; charset=utf-8`, `text/csv; charset=utf-8`, or `application/zip`. GIFT and QTI include an `x-qml-skipped` JSON header when unsupported questions are omitted. Missing questionnaire IDs return 404. `GET /questionnaires/:id/scorm` requires an author key and returns a SCORM 1.2 ZIP with a manifest and launcher. The launcher loads the player from `PUBLIC_URL` (or localhost and `PORT`) and sends completion and scores to the LMS API; the QML server must remain reachable.

```sh
curl -X POST "$API/questionnaires/import?format=qml" \
  -H "x-api-key: $API_KEY" -H 'content-type: application/json' --data-binary @assessment.json
curl "$API/questionnaires/1/export?format=qti" -H "x-api-key: $API_KEY" -o assessment.zip
```

## QML JSON

A document contains `qml`, `questionnaire`, `questions` with stable `key`s, and optional `pools` whose question references use those keys. Import remaps keys to new database IDs. See [QML document](/authoring/qml-document) for a complete example and validation details.

## GIFT

GIFT supports MCQ, Dropdown, Yes-No, Free-Text, Numeric, Matching and Statement. Export skips other types. It emits categories, optional QML points comments and correct feedback where available. Imported plain question blocks become a sequential questionnaire. Rich metadata and branching do not round-trip.

```text
::even::Which is even? {=2 ~3}
```

## CSV

Every header is required: `key,type,text,options,correct,points,category,difficulty,tags,hints,feedbackCorrect,feedbackIncorrect,check`. Headers can be reordered; every data row must have the same number of columns as the header. `options`, `correct`, `tags` and `hints` use `|` between values; `check` is JSON inside a CSV-quoted field. CSV quotes double quotes and permits quoted newlines. Invalid headers, malformed rows, invalid points or invalid check JSON are rejected. Import makes a sequential questionnaire named `Imported CSV`. CSV exports `content.tags`, not the question's top-level `tags`. Option IDs, hint costs, partial feedback, structured question-specific content and flow are not preserved.

```csv
key,type,text,options,correct,points,category,difficulty,tags,hints,feedbackCorrect,feedbackIncorrect,check
q1,MCQ,Which is even?,2|3,2,1,,,,,,,
```

## QTI

QTI import reads XML files from a ZIP and recognizes the QTI 2.x element names used by the parser. QTI 3 hyphenated element names are not recognized by this parser. Export produces a QTI 2.1 package with manifest, test and item XML. Supported export interactions include MCQ, Yes-No, Dropdown, Ranking, Free-Text, Numeric, Fill-in-the-Blank, Slider, Rating, NPS, Hotspot with media, Matching and Matrix. Unsupported items appear in `x-qml-skipped`. Numeric tolerance and some feedback are mapped; not all QML scoring, branching, randomization, localization, hints or metadata survive. External media references are not embedded by the item exporter. QTI packages should be checked against the receiving LMS and its schema requirements; the HTTP import parses XML but does not promise full XSD validation. Request bodies default to a 5 MB limit, configurable with `BODY_LIMIT`.

The QTI exporter defaults Slider to 0–5, Rating to 0–5 and NPS to 0–10 when no range is supplied; these differ from the engine's Slider and Rating defaults. It also uses an explicitly supplied NPS range even though the engine fixes NPS to 0–10. Set and review ranges before relying on an exported package.

## Route reference and worked round trip

The import route requires an author role; the portable export route requires at least viewer, and SCORM requires author. Send `x-tenant-id` to select the tenant when using the operator key. IDs and timestamps below are from one local run and differ on another installation.

| Route | Request field | Type | Default | Constraints and effect |
| --- | --- | --- | --- | --- |
| `POST /questionnaires/import` | `format` query | string | `qml` | `qml`, `gift`, `csv`, `qti`; determines body parser and converter. |
| `POST /questionnaires/import` | body | JSON, text or ZIP | required | Content type must match the format in the table below. |
| `GET /questionnaires/:id/export` | `id` path | integer | required | Existing questionnaire in the current tenant. |
| `GET /questionnaires/:id/export` | `format` query | string | `qml` | One of the four import formats. |
| `GET /questionnaires/:id/scorm` | `id` path | integer | required | Existing questionnaire in the current tenant. |

| Format | Import content type | Export content type | Input and output |
| --- | --- | --- | --- |
| QML | `application/json` | `application/json` | Portable document. |
| GIFT | `text/plain` | `text/plain; charset=utf-8` | Text. |
| CSV | `text/csv` | `text/csv; charset=utf-8` | Text. |
| QTI | `application/zip` | `application/zip` | ZIP archive of XML files. |
| SCORM | No import on this route | `application/zip` | SCORM 1.2 launcher package, not a portable question archive. |

The default body limit is `5mb` for JSON, text and ZIP, controlled by `BODY_LIMIT`. This is a request-body limit; do not assume it also limits decompressed ZIP contents. Import trusted packages and apply upstream limits appropriate to your deployment.

```mermaid
flowchart LR
  F[QML, GIFT, CSV or QTI] --> C[Decode to QML document]
  C --> V[Validate references and definitions]
  V --> T[Create questions, pools and questionnaire transactionally]
  T --> X[Export saved questionnaire]
  X --> O[QML, GIFT, CSV or QTI]
  T --> S[SCORM launcher ZIP]
```

### QML example

Save this minimal document as `assessment.json`:

<!-- qml:questionnaire -->
```json
{
  "qml": "1.0",
  "questionnaire": {
    "name": "Colors",
    "type": "Questionnaire",
    "pool": [{"type": "question", "question": "color"}]
  },
  "questions": [{
    "key": "color",
    "type": "MCQ",
    "points": 1,
    "content": {
      "text": "Which color is primary?",
      "answers": [
        {"id": "a", "answerText": "Red", "isCorrect": true},
        {"id": "b", "answerText": "Green"}
      ]
    }
  }]
}
```

```sh
export API=http://localhost:3303 API_KEY=root-key
curl -sS -X POST "$API/questionnaires/import?format=qml" \
  -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
  --data-binary @assessment.json
curl -sS "$API/questionnaires/1/export?format=qml" \
  -H "x-api-key: $API_KEY" -o exported.json
```

An observed QML import of an exported `Colors` document returned HTTP 201 and the complete response below. The question key `1` was remapped to database ID `4`; the questionnaire's pool uses that new ID.

```json
{"questionnaire":{"name":"Colors","description":null,"tags":null,"type":"Questionnaire","maxQuestions":null,"pool":[{"type":"question","question":4}],"version":null,"difficulty":null,"category":null,"timeLimit":null,"points":null,"passPercentage":null,"passPoints":null,"passText":null,"failText":null,"showResult":true,"showFeedback":true,"feedback":null,"showDifficulty":false,"showCategory":false,"showTags":false,"showTimeLimit":true,"showTime":false,"showPoints":true,"showScore":true,"showPassPercentage":false,"showPassPoints":false,"opensAt":null,"closesAt":null,"maxAttempts":null,"retakeDelay":null,"attemptScoring":null,"quotas":null,"proctoring":null,"tenantId":"default","id":4,"status":"published","createdAt":"2026-12-07T11:06:48.000Z","updatedAt":"2026-12-07T11:06:48.000Z"},"questionIds":{"1":4},"poolIds":{}}
```

The export is a QML document, not this import receipt. Use the returned `questionnaire.id` in subsequent export calls; the example ID above is specific to that run.

### GIFT conversion

Save `::even::Which is even? {=2 ~3}` as `even.gift`, then:

```sh
curl -sS -X POST "$API/questionnaires/import?format=gift" \
  -H "x-api-key: $API_KEY" -H 'content-type: text/plain' --data-binary @even.gift
curl -sS "$API/questionnaires/2/export?format=gift" \
  -H "x-api-key: $API_KEY" -o exported.gift
```

The converter produced this document before database IDs were assigned:

```json
{"qml":"1.0","questionnaire":{"name":"Imported GIFT","type":"Questionnaire","pool":[{"type":"question","question":"even"}]},"questions":[{"key":"even","type":"MCQ","content":{"text":"Which is even?","answers":[{"answerText":"2","isCorrect":true},{"answerText":"3","isCorrect":false}],"multiple":false}}]}
```

In the local run the import returned HTTP 201, questionnaire ID `2`, `questionIds: {"even":2}` and `poolIds: {}`. The exported GIFT for the separate Colors questionnaire was:

```text
// QML points: 1
::1::Which color is primary? {=Red ~Green}
```

### CSV conversion

Save the CSV shown above as `even.csv`; the complete header is mandatory, including empty trailing columns. Import and export it as follows:

```sh
curl -sS -X POST "$API/questionnaires/import?format=csv" \
  -H "x-api-key: $API_KEY" -H 'content-type: text/csv' --data-binary @even.csv
curl -sS "$API/questionnaires/3/export?format=csv" \
  -H "x-api-key: $API_KEY" -o exported.csv
```

The local converter returned:

```json
{"qml":"1.0","questionnaire":{"name":"Imported CSV","type":"Questionnaire","pool":[{"type":"question","question":"q1"}]},"questions":[{"key":"q1","type":"MCQ","points":1,"content":{"text":"Which is even?","answers":[{"answerText":"2","isCorrect":true},{"answerText":"3","isCorrect":false}],"tags":[],"hints":[],"feedback":{}}}]}
```

The HTTP import returned 201, questionnaire ID `3`, `questionIds: {"q1":3}` and `poolIds: {}`. Exporting the separate Colors questionnaire returned:

```csv
key,type,text,options,correct,points,category,difficulty,tags,hints,feedbackCorrect,feedbackIncorrect,check
1,MCQ,Which color is primary?,Red|Green,Red,1,,,,,,,
```

### QTI package example and validation

Generate a package from an existing questionnaire, then import that package. This tests the real package path without requiring an external LMS:

```sh
curl -sS "$API/questionnaires/1/export?format=qti" \
  -H "x-api-key: $API_KEY" -o assessment.zip
curl -sS -X POST "$API/questionnaires/import?format=qti" \
  -H "x-api-key: $API_KEY" -H 'content-type: application/zip' --data-binary @assessment.zip
```

The observed export was HTTP 200 `application/zip`; importing it returned 201 with questionnaire ID `5`, `questionIds: {"1":5}` and `poolIds: {}`. The core converter's package for the GIFT example contains `item1.xml`, `test.xml` and `imsmanifest.xml`. Reading those files back yielded:

```json
{"qml":"1.0","questionnaire":{"name":"Imported GIFT","type":"Questionnaire","pool":[{"type":"question","question":"even"}]},"questions":[{"key":"even","type":"MCQ","content":{"text":"Which is even?","answers":[{"id":"C1","answerText":"2","isCorrect":true},{"id":"C2","answerText":"3","isCorrect":false}],"multiple":false},"points":1}]}
```

QTI ZIP import extracts `.xml` entries and parses recognized items; it does not perform XSD validation. The repository's schema test validates representative exported item, test and manifest XML against IMS QTI 2.1 and content-package schemas using `xmllint`, and imports pinned IMS sample items. That test does not guarantee every possible generated document or a receiving LMS's profile is valid. Validate packages with the receiving system and its schema before deployment.

### SCORM package

```sh
curl -sS "$API/questionnaires/1/scorm" \
  -H "x-api-key: $API_KEY" -o questionnaire-scorm.zip
```

The observed response was HTTP 200 `application/zip`; the archive contains `imsmanifest.xml` and `index.html`. The launcher searches parent windows for the SCORM API, initializes it, and on `qml-complete` writes raw, minimum and maximum scores and passed/failed/completed status, commits and finishes. It loads the player from the configured public API base; this is not an offline copy of the assessment. Configure `PUBLIC_URL` to an address accessible to learners and allow the LMS to load it.

## Mapping and error handling

| Format | Preserved or mapped | Loss and caveats |
| --- | --- | --- |
| QML | Question and pool keys, flow and rich definitions | Database IDs are remapped; tenant-specific IDs are not portable. |
| GIFT | Supported questions, choices, category, points comments and correct feedback | Unsupported questions are skipped; branching and much metadata do not round-trip. |
| CSV | Common text, choices, correctness, points, tags, hints, feedback and check columns | Pipe-separated values cannot encode arbitrary embedded pipes; option IDs, hint costs, nested content and flow are lost. |
| QTI | Supported interactions, some scoring and feedback, sequential test references | Unsupported questions are skipped; richer branching, hints, localization and other QML metadata may be lost; media is referenced rather than embedded. |
| SCORM | Launches a server-hosted questionnaire and reports LMS completion and scores | Not a questionnaire import format; requires network access to the QML service and player. |

| Condition | Status or behavior | Remedy |
| --- | --- | --- |
| Missing or invalid key / insufficient role | 401 / 403 | Supply a key with the required tenant role. |
| Invalid format or definition | 400 | Correct the query or document and inspect issues. |
| Duplicate question on import | Imported as another question | Review and deduplicate imported content in the bank. |
| Missing questionnaire | 404 | Use an existing ID in the correct tenant. |
| Oversized request | 413 | Reduce the package or adjust `BODY_LIMIT`. |
| Unsupported GIFT or QTI export item | 200 with `x-qml-skipped` when nonempty | Inspect the JSON header and revise the source or use QML. |
| Bad ZIP | Import fails | Provide a valid supported ZIP; malformed archive errors need not be returned as a 400. |

See [QML document](/authoring/qml-document), [Studio](/authoring/studio) and [player](/delivery/player).
