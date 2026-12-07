# AI grading

Set `check.method` to `AI` on a `Free-Text` or `Media-Response` question. An OpenAI-compatible provider evaluates text or a transcript. Use [manual review](/grading/manual-review) when an automated judgment is inappropriate or unavailable.

```mermaid
flowchart LR
  A[Submitted answer] --> B{Media without transcript?}
  B -->|yes| C[Transcribe owned media]
  B -->|no| D[Evaluate text]
  C --> D
  D -->|valid response| E[Score and feedback]
  C -->|failure| F[Pending review]
  D -->|failure| F
```

## Configure a question

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `check.method` | string | Type dependent | `AI` | Selects AI evaluation. |
| `check.checkType` | string | `Meaning` | `Meaning`, `Sentimental Analysis`, or `Custom` | Selects the system instruction. |
| `check.prompt` | string | absent | Free text | Adds grading instructions for Free-Text. |
| `check.sensitivity` | number | absent | Intended range 0–1 | Adds a strictness instruction for Free-Text; also affects the local Meaning fallback. |
| `check.rubric` | array | absent | Unique nonempty IDs; positive finite criterion points; explicit question points must equal their sum | Requests criterion scores rather than a single ratio. |
| `check.rubric[].id` | string | required | Unique within rubric | Key in returned criterion scores. |
| `check.rubric[].criterion` | string | required by model | Describe the criterion | Included in the provider request. |
| `check.rubric[].points` | number | required | Positive and finite | Maximum for the criterion. |
| `check.rubric[].description` | string | absent | Optional | Included in the provider request. |
| `content.answers` | array | absent | First answer not marked `isCorrect: false` is used | Supplies the Free-Text reference. |
| `points` | number | Type dependent | Nonnegative; if set with rubric, equals its total | Maximum score. |

The API validates `check` as an object, not as a nested DTO. The rubric checks enforce IDs, positive finite points, and the total, but do not validate the criterion text or description types.

`Meaning` asks the model to compare meaning while ignoring wording, spelling and style. `Sentimental Analysis` asks for a sentiment score from 0 to 1; `Custom` says to follow grading instructions. For Media-Response, the current handler passes the question, transcript, check type and rubric, but **does not pass** `prompt`, `sensitivity`, or a reference answer to the evaluator. Do not rely on those settings for media grading.

## Worked example: rubric grading

Set `QML_URL` and an author-capable `AUTHOR_KEY`; never expose that key to respondents. `POST /questions` requires author access and returns 201. `POST /answers` is public and returns 201 with a saved answer; use the returned question ID rather than assuming it is 1.

```sh
curl -sS -X POST "$QML_URL/questions" \
  -H "x-api-key: $AUTHOR_KEY" -H 'content-type: application/json' \
  -d '{"type":"Free-Text","points":2,"content":{"text":"What is the capital of France?","answers":[{"answerText":"Paris"}]},"check":{"method":"AI","checkType":"Meaning","prompt":"Reward a correct capital.","sensitivity":0.7,"rubric":[{"id":"accuracy","criterion":"Correct capital","points":2}]}}'
curl -sS -X POST "$QML_URL/answers" -H 'content-type: application/json' \
  -d '{"questionId":1,"userAnswer":"Paris"}'
```

On a local instance using a **stub model**, the first response was:

```json
{"type":"Free-Text","check":{"method":"AI","checkType":"Meaning","prompt":"Reward a correct capital.","sensitivity":0.7,"rubric":[{"id":"accuracy","criterion":"Correct capital","points":2}]},"points":2,"content":{"text":"What is the capital of France?","answers":[{"answerText":"Paris"}]},"tenantId":"default","contentHash":"4e8f9044c4ca9a177d2afc1007096af6b2062740c1f4888d2506c85181134101","searchText":"free text what is the capital of france paris","minChar":null,"maxChar":null,"autoHints":false,"difficulty":null,"category":null,"tags":null,"irt":null,"timeLimit":null,"version":null,"id":1,"status":"approved","createdAt":"2026-12-07T11:05:29.000Z","updatedAt":"2026-12-07T11:05:29.000Z","duplicates":[]}
```

The stub returned `{"criteria":{"accuracy":2},"feedback":"Correct."}` as the chat message content. The saved answer was:

```json
{"questionId":1,"userAnswer":"Paris","validationResult":{"outcome":"correct","isCorrect":true,"score":2,"maxScore":2,"percentage":100,"feedback":"Correct.","hintCost":0,"usedHints":[],"details":{"criteria":{"accuracy":2}}},"outcome":"correct","score":2,"usedHints":[],"tenantId":"default","questionnaireId":null,"sessionId":null,"userId":null,"timeSpent":null,"id":1,"submittedAt":"2026-12-07T11:05:29.000Z"}
```

### Exact provider request

The stub captured this JSON body at `/v1/chat/completions`. The `user` message content is itself a JSON-encoded string; the request also carried `Authorization: Bearer stub` and `Content-Type: application/json`.

```json
{
  "model": "gpt-4o-mini",
  "temperature": 0,
  "response_format": { "type": "json_object" },
  "messages": [
    {
      "role": "system",
      "content": "You are a strict exam grader.\nScore how closely the answer matches the meaning of the reference answer, ignoring wording, spelling and style.\nGrading instructions: Reward a correct capital.\nStrictness from 0 (lenient) to 1 (exact): 0.7.\nGrade each rubric criterion. Reply with JSON only: {\"criteria\": {\"<criterion id>\": points awarded between 0 and its points}, \"feedback\": short string for the respondent}."
    },
    {
      "role": "user",
      "content": "{\"question\":\"What is the capital of France?\",\"reference\":\"Paris\",\"rubric\":[{\"id\":\"accuracy\",\"criterion\":\"Correct capital\",\"points\":2}],\"answer\":\"Paris\"}"
    }
  ]
}
```

## Parsing, scoring and failures

Without a rubric the model is instructed to return `score` between 0 and 1 and optional string `feedback`. QML converts the score to a number, rejects a non-finite result and clamps the grading ratio. With a rubric it requests `criteria` keyed by ID and optional feedback; each value is converted to a number and clamped from zero to that criterion's maximum. Missing or nonnumeric criterion values become zero; their sum divided by the rubric total is the ratio. An absent or non-string feedback is ignored.

Grading requests JSON-object mode, not strict schema mode. The shared OpenAI client can request strict JSON schema for other callers and retries in JSON-object mode when the schema request gets a 4xx; that fallback is not used by grading. In both modes it parses `choices[0].message.content` as JSON. Invalid JSON, HTTP errors, timeouts, missing usable score and other evaluator errors queue the answer as `pending`, not incorrect. A malformed but parseable rubric object can instead yield zero criteria; review model output quality.

After five consecutive client failures, the chat circuit opens for 30 seconds; requests during that period fail immediately. Transcription has a separate circuit with the same defaults. If no provider is configured, Free-Text `Meaning` with a reference uses local similarity and sensitivity; other AI checks remain pending. A configured provider that fails does not switch to local similarity. Pending answers can be graded by a reviewer; see [manual review](/grading/manual-review).

| HTTP operation | Authentication | Request fields | Success | Common failures |
| --- | --- | --- | --- | --- |
| `POST /questions` | Author API key | `type`, `content`, optional `points`, `check` above | 201 question | 400 invalid definition; 401 missing/invalid key; 403 insufficient role; 409 duplicate. |
| `POST /answers` | Public | Integer `questionId`, `userAnswer`; optional `questionnaireId`, `userId`, `usedHints`, `timeSpent` | 201 saved answer | 400 invalid response or DTO; 404 unknown question; 429 rate limited. Provider failure normally produces a 201 pending answer. |

## Media transcription

A nonempty submitted `transcript` is used directly. Otherwise QML reads a QML-owned media object and sends the bytes to the provider; external URLs cannot be transcribed. Submission also checks ownership for QML media URLs, including session ownership and completed upload. The response URL must use HTTP or HTTPS. A missing transcript, unavailable transcriber, oversized media or transcription error produces pending review. See [media uploads](/delivery/media) for upload authentication and signed URLs.

In a local run, an author created an `audio/wav` upload of four bytes, PUT the bytes `test`, completed it, and submitted its QML URL to an AI Media-Response question. This was a **stub model**, not real audio recognition: it returned `{"text":"Paris"}`, then the chat stub returned the rubric score. The answer's `validationResult` was `{"outcome":"correct","isCorrect":true,"score":2,"maxScore":2,"percentage":100,"feedback":"Correct.","hintCost":0,"usedHints":[],"details":{"criteria":{"accuracy":2}}}`.

The transcription stub captured this multipart body; the boundary is generated per request:

```text
------formdata-undici-031585599231
Content-Disposition: form-data; name="model"

whisper-1
------formdata-undici-031585599231
Content-Disposition: form-data; name="file"; filename="audio"
Content-Type: audio/wav

test
------formdata-undici-031585599231--
```

The request was `POST` to the provider's `/audio/transcriptions` with bearer authorization. QML expects a JSON object whose `text` field is a string. `MEDIA_MAX_BYTES` applies while streaming the owned object into memory and also governs upload limits; it is not a guarantee that a provider accepts that size or format.

## Environment and operations

| Variable | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `AI_API_KEY` | string | unset | Provider credential | Enables evaluator and transcriber; sent as bearer token. |
| `AI_BASE_URL` | URL | `https://api.openai.com/v1` | HTTP(S) | Base for chat and transcription endpoints. |
| `AI_MODEL` | string | `gpt-4o-mini` | Provider-supported chat model | Selects chat model. |
| `AI_TRANSCRIBE_MODEL` | string | `whisper-1` | Provider-supported transcription model | Selects audio transcription model. |
| `AI_TIMEOUT_MS` | integer | `15000` | Nonnegative integer at startup | Timeout per provider request in milliseconds. |
| `MEDIA_MAX_BYTES` | integer | `52428800` | Nonnegative integer at startup | Maximum upload and transcription bytes. |

The provider receives question text, the first eligible reference, rubric, respondent answer or transcript, and applicable grading instructions. Transcription sends the file itself. Assess consent, retention, access controls and provider terms before sending sensitive information; prompts and answers can contain personal data. Each graded answer can incur a chat request, and media without a transcript adds transcription. Provider-side budgets, rate limits and usage monitoring are necessary: the timeout and circuit breakers are not spending limits.

See [question types](/authoring/question-types), [scoring](/authoring/scoring), and [manual review](/grading/manual-review).
