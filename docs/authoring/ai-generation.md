# AI question generation

`POST /questions/generate` creates candidate question definitions using an OpenAI-compatible chat-completions provider. It requires an API key with the author role; send `x-tenant-id` when targeting a tenant other than the default. Generation sends the supplied text and candidate content to the provider: do not send confidential or personal material without an appropriate agreement.

## Request

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `count` | integer | required | 1–20 | Maximum accepted questions requested. |
| `text` | string | omitted | At most 20,000 characters | Source material sent to the model. |
| `topic` | string | omitted | None beyond string validation | Topic sent to the model. |
| `types` | string array | `MCQ`, `Free-Text`, `Yes-No` | 1–20 entries; supported values below | Limits requested and accepted question types. |
| `difficulty` | string | omitted | `very-easy`, `easy`, `medium`, `hard`, `very-hard` | Passed to the model. |
| `language` | string | omitted | String | Passed to the model. |
| `save` | boolean | `false` | Boolean | Save accepted questions in the tenant's question bank. |

Supported types are `MCQ`, `Dropdown`, `Free-Text`, `Numeric`, and `Yes-No`. A different type produces this observed 400 response:

```json
{"statusCode":400,"code":"UNSUPPORTED_GENERATION_TYPE","message":"Supported question types: MCQ, Dropdown, Free-Text, Numeric, Yes-No"}
```

## Worked example

This response was observed with a local stub OpenAI-compatible model returning the MCQ below and `{"answer":"a"}` for its blind answer. A real model's results vary.

```sh
export API=http://localhost:3303
export API_KEY=root-key
curl -sS "$API/questions/generate" \
  -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
  -d '{"count":1,"topic":"math","types":["MCQ"],"save":false}'
```

HTTP 201:

```json
{"questions":[{"type":"MCQ","content":{"text":"What is 2 + 2?","answers":[{"id":"a","answerText":"4","isCorrect":true},{"id":"b","answerText":"5","isCorrect":false}]}}],"rejected":[]}
```

| Response field | Type | Meaning |
| --- | --- | --- |
| `questions` | array | Accepted cleaned definitions, or saved question records when `save` is true. |
| `rejected` | array | Original model candidates and their `issues` containing `path` and `message`. |

An accepted result can contain fewer than `count` questions; rejection is not an HTTP error. Review the content and answer keys before use. `save: false` does not persist anything; with `save: true`, accepted candidates go through bulk creation and a duplicate conflict can fail the request.

## Generation and checking

```mermaid
flowchart TD
  A[Request] --> B[Generate candidates with examples and schema]
  B --> C[Clean and validate]
  C -->|invalid| R[Rejected with issues]
  C -->|valid| D[Present without answer key]
  D --> E[Ask model for independent answer]
  E --> F[Grade answer using engine]
  F -->|not correct or grading fails| R
  F -->|correct| G[Accepted]
  R --> H{Fewer than requested?}
  G --> H
  H -->|one retry available| B
  H -->|done| I[Return or save accepted]
```

The prompt requests factually correct, unambiguous questions, supplies a per-type example and asks the model not to include a `check` field. The generated JSON Schema has a `questions` array whose items are alternatives based on those examples; object properties are required and additional properties are disallowed. The client requests `json_schema` with `strict: true`; if that request gets any 4xx response, it retries as `json_object`. Blind-answer requests use JSON object mode directly.

Before validation, the service keeps recognized top-level question and content fields and filters selected nested fields such as answers, hints, feedback, ranges and rubric entries. It assigns missing answer IDs as `option1`, `option2`, and so on, and normalizes answer correctness flags. It checks DTO constraints, selected nested structure, the requested type, the requested count and engine validation. The blind check presents the question without the key, grades the model's answer and rejects anything not graded `correct`; this is not an independent human review and cannot guarantee factual correctness.

There are at most two generation attempts. Each candidate that reaches the blind check requires another provider request, and schema fallback may add a request. Costs and latency therefore depend on rejected candidates, the provider, input length and model; calls happen during the API request.

## Provider configuration

| Variable | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `AI_API_KEY` | string | unset | Provider credential | Enables the client when set. |
| `AI_BASE_URL` | URL | `https://api.openai.com/v1` | OpenAI-compatible endpoint | Client appends `/chat/completions`. |
| `AI_MODEL` | string | `gpt-4o-mini` | Provider model name | Selects the model. |
| `AI_TIMEOUT_MS` | number | `15000` | Positive integer | Per HTTP request timeout. |

The shared client opens its circuit after five consecutive failures for 30 seconds; successful calls reset the failure count. See [configuration](/operations/configuration).

## Errors and limits

| Condition | Status | Code or effect |
| --- | --- | --- |
| No configured provider | 503 | `AI_UNAVAILABLE` |
| Unsupported type | 400 | `UNSUPPORTED_GENERATION_TYPE` and supported list |
| Invalid request fields | 400 | DTO validation response |
| Provider JSON lacks a questions array | 502 | `AI_INVALID_RESPONSE` |
| Invalid candidate or disputed answer | 201 | Candidate appears in `rejected` |
| Duplicate on save | 409 | `DUPLICATE_QUESTION` |
| Provider HTTP failure, timeout, malformed JSON or open circuit | Server error | Request fails; no fabricated answer is substituted. |

See the [question bank](/authoring/question-bank) and [Studio](/authoring/studio) for reviewing and editing accepted questions.
