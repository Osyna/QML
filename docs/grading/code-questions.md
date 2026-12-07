# Code questions

A `Code` question runs submitted source against author-supplied input/output tests. Configure either a Judge0-compatible service or the opt-in local sandbox. Without a usable runner the answer is `pending` for [manual review](/grading/manual-review), not automatically incorrect.

```mermaid
flowchart LR
  A[Submitted source] --> B{Runner available?}
  B -->|yes| C[Run each test]
  C --> D[Weight passing tests]
  D --> E[Score and outcome]
  B -->|no or runner throws| F[Pending review]
```

## Question and test fields

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `type` | string | required | `Code` | Selects code grading. |
| `content.text` | string | required | Nonempty | Prompt shown to respondent. |
| `content.language` | string | required | Nonempty; runner must support it | Selects the execution language. Local mode accepts exactly lowercase `javascript` or `python`. |
| `content.starter` | string | absent | Optional | Starter source shown to respondent. |
| `content.tests` | array | required | At least one test | Tests run against submitted source. |
| `content.tests[].input` | string | required by model | Standard input | Input supplied for the test. |
| `content.tests[].output` | string | required by model | Expected standard output | Output used for comparison. |
| `content.tests[].hidden` | boolean | false | Optional | Omitted from the presented question when true; still graded. |
| `content.tests[].points` | number | `1` | Positive if supplied | Weight in the passing fraction, not additional question points. |
| `points` | number | Type dependent | Nonnegative | Maximum question score. |
| `userAnswer` | string | required for a code response | At most 65,536 characters and 65,536 UTF-8 bytes | Program to execute. |

The API validates `content` as an object, but does not validate the nested test input and output types at the DTO boundary. Authors must supply the string fields shown here; malformed nested test data can fail during execution rather than question creation.

The ratio is the sum of passing test weights divided by the sum of all weights. The engine applies that ratio to question points, threshold, hints and any penalty. See [scoring](/authoring/scoring). The API returns the overall grade, not individual test output. Hidden tests are omitted from the respondent presentation but are not a guarantee of secrecy against inference through repeated submissions.

For local execution, output comparison normalizes CRLF and CR to LF, trims trailing whitespace from each line, then trims the whole result. Judge0 determines acceptance using its own comparison and status. An execution error or timeout after local startup is a failed test; an unavailable runner, unsupported language or sandbox startup failure queues the whole answer as pending.

## Worked example: local session

Start the API with `CODE_SANDBOX=local`, after meeting the isolation requirements below. Set `QML_URL` and an author-capable `AUTHOR_KEY`; keep the author key on the server. Create the question, create a questionnaire with its actual returned ID, then publish it:

```sh
curl -sS -X POST "$QML_URL/questions" -H "x-api-key: $AUTHOR_KEY" \
  -H 'content-type: application/json' \
  -d '{"type":"Code","points":2,"content":{"text":"Print four","language":"javascript","tests":[{"input":"","output":"4"}]}}'
curl -sS -X POST "$QML_URL/questionnaires" -H "x-api-key: $AUTHOR_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"Code session","type":"Questionnaire","pool":[{"type":"question","question":2}]}'
curl -sS -X POST "$QML_URL/questionnaires/1/publish" -H "x-api-key: $AUTHOR_KEY" \
  -H 'content-type: application/json' -d '{}'
```

IDs in the example are from the local run; replace them with the IDs returned by your instance. The question creation returned 201:

```json
{"type":"Code","points":2,"content":{"text":"Print four","language":"javascript","tests":[{"input":"","output":"4"}]},"tenantId":"default","contentHash":"562e6ca82dbe70514cb3d59f5f848818b817a6b478532e269848309ccd077ee2","searchText":"code print four","minChar":null,"maxChar":null,"check":null,"autoHints":false,"difficulty":null,"category":null,"tags":null,"irt":null,"timeLimit":null,"version":null,"id":2,"status":"approved","createdAt":"2026-12-07T11:05:29.000Z","updatedAt":"2026-12-07T11:05:29.000Z","duplicates":[]}
```

Start a public session and use its returned token for the current-step answer. To repeat with failing code, start a **new** session and use its ID and token. Tokens below are examples only.

```sh
curl -sS -X POST "$QML_URL/sessions" -H 'content-type: application/json' \
  -d '{"questionnaireId":1}'
curl -sS -X POST "$QML_URL/sessions/1/answer" \
  -H "x-session-token: $SESSION_TOKEN" -H 'content-type: application/json' \
  -d '{"userAnswer":"print(2+2)","step":0,"attempt":0}'
```

The local sandbox returned HTTP 200 for each answer. For `print(2+2)`, the complete response was:

```json
{"result":{"outcome":"correct","isCorrect":true,"score":2,"maxScore":2,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":1,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":2,"max":2},"attempt":0,"startedAt":"2026-12-07T11:05:54.000Z","completedAt":"2026-12-07T11:05:54.316Z"}}
```

Submitting `print(3)` in the second session returned:

```json
{"result":{"outcome":"incorrect","isCorrect":false,"score":0,"maxScore":2,"percentage":0,"feedback":"Wrong answer","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":2,"questionnaireId":1,"version":1,"userId":null,"metadata":null,"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":0,"max":2},"attempt":0,"startedAt":"2026-12-07T11:05:54.000Z","completedAt":"2026-12-07T11:05:54.375Z"}}
```

| Route | Authentication | Request | Success | Common failures |
| --- | --- | --- | --- | --- |
| `POST /questions` | Author API key | Question fields above | 201 question | 400 invalid definition; 401 missing/invalid key; 403 insufficient role; 409 duplicate. |
| `POST /questionnaires` | Author API key | `name`, `type`, `pool` referencing question | 201 questionnaire | 400 invalid definition; 401/403 credentials. |
| `POST /questionnaires/:id/publish` | Author API key | Empty JSON object | 200 questionnaire and version | 400 invalid flow; 401/403 credentials; 404 unknown questionnaire. |
| `POST /sessions` | Public | Integer `questionnaireId` | 201 session and token | 400 invalid request; 404 unknown questionnaire; 429 rate limited. |
| `POST /sessions/:id/answer` | Session token or staff key | `userAnswer`, optional current `step` and `attempt` | 200 result and session | 400 invalid response; 403 invalid token; 404 unknown session; 409 stale or unavailable session. Runner failure can instead return a pending result. |

For standalone grading use public `POST /answers` with `{ "questionId": 2, "userAnswer": "print(2+2)" }`; success is 201 and includes the saved `validationResult`. It does not create a session. See [sessions](/delivery/sessions) for complete lifecycle and error details.

## Judge0

Set `CODE_RUNNER_URL` to a reachable Judge0-compatible service; optionally set `CODE_RUNNER_TOKEN` for the `x-auth-token` header. QML requests `/languages` once and caches the result, clearing the cache if the request fails. An all-digit language string is passed through as a numeric ID; otherwise QML picks the first language whose name starts with the requested language, case-insensitively. For example, `python` can match `Python (3.8.1)`; available languages and their ordering are determined by the service.

QML sends one concurrent `POST` to `/submissions?base64_encoded=false&wait=true` for each test, with `language_id`, `source_code`, `stdin` and `expected_output`. Status ID `3` alone counts as passed. Each HTTP request has a 20-second timeout. Unsupported languages, HTTP failures or timeouts cause pending review; do not assume QML retries failed Judge0 submissions.

## Local sandbox

`CODE_SANDBOX=local` runs JavaScript in QuickJS WebAssembly and Python in Pyodide, one sandboxed process per test. JavaScript has `input()`, `readline()`, `print()` and `console.log()`; Python uses standard input and output. Only exact language names `javascript` and `python` are supported locally, regardless of languages installed on the host.

```mermaid
flowchart TB
  A[QML API process] --> B[Concurrency queue]
  B --> C[Bubblewrap namespaces: no shared network, cleared environment]
  C --> D[Read-only runtime mounts and temporary filesystem]
  D --> E[prlimit CPU, address space, process and file limits]
  E --> F[Node permission model and heap limit]
  F --> G[QuickJS or Pyodide WebAssembly interpreter]
  G --> H[Untrusted source]
```

Linux must allow working user namespaces, bubblewrap, `prlimit` and Node's `--permission`. QML probes all three mechanisms and refuses local execution if any fails; installing the binaries alone is insufficient. Bubblewrap unshares namespaces, clears environment variables, gives the child limited read-only runtime mounts and a temporary `/tmp`, and uses a separate network namespace. The child also runs with reduced scheduling priority, rlimits and Node filesystem-read permissions; QuickJS has its own memory limit. These layers reduce exposure but do not replace a hardened host or separate isolation boundary.

| Variable | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `CODE_SANDBOX` | string | unset | `local` or unset; cannot coexist with `CODE_RUNNER_URL` | Enables local sandbox. |
| `CODE_RUNNER_URL` | URL | unset | HTTP(S); cannot coexist with `CODE_SANDBOX` | Uses remote Judge0-compatible runner. |
| `CODE_RUNNER_TOKEN` | string | unset | Optional | Sends `x-auth-token` to Judge0. |
| `CODE_TIMEOUT_MS` | integer | `5000` | Nonnegative integer | Per-test wall timeout after interpreter signals readiness. |
| `CODE_MEMORY_MB` | integer | `256` | Nonnegative integer | Node old-space limit and QuickJS runtime memory setting; address-space rlimit is 2048 MiB plus this value. |
| `CODE_SANDBOX_CONCURRENCY` | integer | Half available CPUs, minimum 1 | Positive integer to override; zero falls back to default | Maximum concurrent local test processes. |

Interpreter startup has a separate 15-second deadline; initialization failures are retried once. Output is capped at 64 KiB in the interpreter, with separate parent-side output guards. Tests queue when concurrency is exhausted. Approximately 75 ms for JavaScript and 1.5 s for Python per run were measured on one Linux development host; startup dominates; expect variation. Measure on the deployment hardware, especially with concurrent Python tests.

| Boundary | Local sandbox | Judge0-compatible deployment |
| --- | --- | --- |
| Execution location | Child processes on the API host, within bubblewrap and interpreter layers | Separate service and its workers; isolation depends on that deployment. |
| Languages | `javascript`, `python` only | Whatever the Judge0 service reports or accepts by numeric ID. |
| Network and filesystem | Bubblewrap namespace and limited mounts; host kernel remains a shared dependency | Configure worker network, filesystem and kernel isolation independently. |
| Resource limits | QML timeout, rlimits, heap and concurrency settings | Configure Judge0 worker limits separately; QML imposes a 20-second HTTP timeout. |
| Best use | Controlled deployments with verified host isolation | Prefer separately hardened infrastructure for hostile public workloads. |

The supplied Docker image installs bubblewrap and util-linux tools. The container runtime must still permit the required user namespaces and sandbox operations; a restrictive container can cause safe refusal. Test the actual runtime configuration, avoid granting broad privileges simply to make the sandbox work, and isolate the service from sensitive networks and credentials. See [Docker deployment](/operations/docker).
