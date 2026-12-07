# TypeScript API client

`@qml/client` wraps selected HTTP endpoints with `fetch`. Use it for API-backed authoring and delivery; use [core](/sdk/core) for an in-process engine. The client package metadata declares version `1.0.0` and includes `dist/` with JavaScript and declarations.

```sh
npm install @qml/client
```

## Client configuration

| Option | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `baseUrl` | `string` | Required | One trailing slash is removed before endpoint paths are appended. |
| `apiKey` | `string` | Absent | A truthy value is sent in `x-api-key` on every request. |
| `fetch` | `typeof fetch` | `globalThis.fetch` | Supply a compatible implementation if the runtime has none. |

Session methods that accept a token send it as `x-session-token`. JSON bodies set `content-type: application/json`. `sessions.start` and `sessions.submit` send `Idempotency-Key`; they default to `crypto.randomUUID()`. Pass a stable key explicitly when retrying the same operation.

The client has no option for `x-qml-device`. Device-locked sessions need a custom `fetch` implementation that adds this header to guarded session requests, or direct HTTP requests. Similarly, tenant selection and other custom headers require a custom fetch implementation.

Keep API keys on a trusted backend, not in browser bundles. Session tokens are bearer credentials: do not log or expose them.

## Create and answer a questionnaire

The following example was type-checked against the generated schema and run against a local SQL.js API. The request aliases come from `ApiPaths`; free-form content and answer values are `unknown`, so validate untrusted input before sending it. The two resource creation helpers return `unknown`, so this example narrows their expected IDs with assertions; production code should validate the responses.

```ts
import { createQmlClient, type ApiPaths } from '@qml/client';

type QuestionBody = ApiPaths['/questions']['post']['requestBody']['content']['application/json'];
type QuestionnaireBody = ApiPaths['/questionnaires']['post']['requestBody']['content']['application/json'];
type AnswerBody = ApiPaths['/sessions/{id}/answer']['post']['requestBody']['content']['application/json'];
type ReviewBody = ApiPaths['/answers/{id}/review']['patch']['requestBody']['content']['application/json'];

async function main() {
  const client = createQmlClient({ baseUrl: 'http://localhost:3502', apiKey: 'root-key' });
  const questionBody: QuestionBody = {
    type: 'MCQ',
    content: { text: 'Capital of France?', answers: [
      { answerText: 'Paris', isCorrect: true },
      { answerText: 'Lyon', isCorrect: false },
    ] },
  };
  const question = await client.questions.create(questionBody) as { id: number };
  const questionnaireBody: QuestionnaireBody = {
    name: 'Capital', type: 'Questionnaire',
    pool: [{ type: 'question', question: question.id }],
  };
  const questionnaire = await client.questionnaires.create(questionnaireBody) as { id: number };
  const session = await client.sessions.start({ questionnaireId: questionnaire.id }, 'sdk-docs-start');
  const view = await client.sessions.get(session.id, session.token);
  const answerBody: AnswerBody = { userAnswer: 'Paris' };
  const result = await client.sessions.answer(session.id, session.token, answerBody);
  const results = await client.sessions.results(session.id, session.token);
  const queue = await client.answers.reviewQueue();
  const reviewBody: ReviewBody = { score: 1, feedback: 'Reviewed' };
  console.log(JSON.stringify({ questionId: question.id, questionnaireId: questionnaire.id,
    sessionId: session.id, status: view.status, result, results, queue, reviewBody }));
}
main().catch(console.error);
```

Observed output (IDs and timestamps vary; the review body is constructed but not submitted because the queue is empty):

```json
{"questionId":1,"questionnaireId":1,"sessionId":1,"status":"active","result":{"result":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":1,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":1,"max":1},"attempt":0,"startedAt":"2026-12-07T11:05:46.000Z","completedAt":"2026-12-07T11:05:46.624Z"}},"results":{"sessionId":1,"questionnaireId":1,"questionnaireName":"Capital","version":1,"userId":null,"metadata":null,"status":"completed","totalScore":1,"maxScore":1,"percentage":100,"passed":null,"pendingReview":0,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.011,"results":[{"step":0,"questionId":1,"questionText":"Capital of France?","userAnswer":["Paris"],"validationResult":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"correctAnswer":["Paris"]}],"startedAt":"2026-12-07T11:05:46.000Z","completedAt":"2026-12-07T11:05:46.624Z"},"queue":[],"reviewBody":{"score":1,"feedback":"Reviewed"}}
```

Start keys must be unique for distinct requests; reuse the same key and body for a retry. The server controls publication, roles and session eligibility. See [sessions](/delivery/sessions) for request details and [API authentication](/platform/tenants-and-keys) for key roles.

### Request fields used above

| Field | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `type` | `string` | Required | Supported question type; `MCQ` parses choice responses. |
| `content` | object | Required | Contains the question text and choices. |
| `name` | `string` | Required | Questionnaire name. |
| `pool` | array | Absent | Flow nodes reference the created question ID. |
| `questionnaireId` | number | Required | Identifies the questionnaire to start. |
| `userAnswer` | any JSON value | Absent | Shape depends on the current question type. |

The question and questionnaire calls require an authorized API key. Session access uses its token. Detailed routes, request constraints, and authorization are in [question bank](/authoring/question-bank), [sessions](/delivery/sessions), and the [HTTP reference](/reference/http-api).

```mermaid
flowchart LR
  Q[Create question] --> D[Create questionnaire]
  D --> S[Start session]
  S --> A[Answer current question]
  A --> R[Get results]
```

## Methods

All method return values are promises. List parameters accept `Record<string, string | number | boolean | undefined>`; undefined values are omitted and others are encoded with `URLSearchParams`. Numeric resource IDs are encoded in paths.

| Group | Methods |
| --- | --- |
| `questions` | `list(params?)`, `get(questionId)`, `create(body)`, `update(questionId, body)`, `delete(questionId)` |
| `questionnaires` | `list(params?)`, `get(questionnaireId)`, `create(body)`, `update(questionnaireId, body)`, `delete(questionnaireId)`, `import(body)`, `export(questionnaireId)`, `publish(questionnaireId)` |
| `sessions` | `start(body, idempotencyKey?)`, `get(sessionId, token)`, `answer(sessionId, token, body)`, `hint(sessionId, token)`, `draft(sessionId, token, body)`, `submit(sessionId, token, body, idempotencyKey?)`, `results(sessionId, token)` |
| `answers` | `reviewQueue(params?)`, `review(answerId, body)` |

`reviewQueue` calls the answers list with `outcome: 'pending'`, overriding an `outcome` supplied in `params`. The client does not wrap every API route; use `fetch` or another generated client for the rest. The [HTTP API](/reference/http-api) describes the full surface.

## Types and errors

`ApiPaths` is the exported OpenAPI `paths` type. `Session` is `{ id: number; status: string; [key: string]: unknown }`; `sessions.start` adds `token: string` to it. Create/update question and questionnaire, start, answer, draft, batch submission and review inputs derive from generated schema types. Answer values are intentionally `unknown` to support different question types. Responses other than start and get are generally `unknown`, so validate them at application boundaries.

Non-2xx HTTP responses throw `QmlApiError`, an `Error` with `status`, `code`, `message` and optional `issues`. If the response lacks a code, the client uses `HTTP_ERROR`; if it lacks a message, it uses HTTP status text. Response bodies are parsed as JSON when possible, otherwise returned as text on success. Network failures from `fetch` propagate rather than being converted to `QmlApiError`. See [error codes](/reference/errors).

| Error property | Type | Default | Effect |
| --- | --- | --- | --- |
| `status` | `number` | HTTP response status | Enables status-based handling. |
| `code` | `string` | `HTTP_ERROR` | API error code, if supplied. |
| `message` | `string` | HTTP status text | API error message, if supplied. |
| `issues` | `unknown` | `undefined` | Validation details when supplied by the API. |

## Common mistakes

- Passing a new idempotency key on retry can create a second operation. Retain the key and request body for the original operation.
- Treating `unknown` responses as validated data does not check the server response. Validate the fields your application consumes.
- Publishing a server API key in browser code gives users that key's authority. Use a server-side integration and restrict its role.
- Assuming a session token grants authoring permissions confuses two separate credentials. Use the appropriate API key for authoring.

## Regenerate types

From the repository root:

```sh
npm run openapi
npm run build:sdk
```

`openapi` builds the server and regenerates `openapi.json`; `build:sdk` runs `openapi-typescript` on that file into `sdk/typescript/src/schema.d.ts`, compiles the client, and copies the schema declaration into `dist/`. Regeneration does not add wrappers for new routes automatically.
