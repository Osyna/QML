# Flows

A questionnaire's `pool` is an ordered list of flow nodes. The core expands pools and random groups, compiles the result, and keeps the program counter and answers in session state. A group can organize a section, but it does not display a heading by itself. See [question bank](/authoring/question-bank), [expressions](/authoring/expressions), and [sessions](/delivery/sessions).

```mermaid
flowchart LR
  D[Questionnaire and pools] --> E[Expand using seed]
  E --> C[Compile and validate]
  C --> S[Create session]
  S --> Q[Ask current question]
  Q --> A[Grade or skip]
  A --> N{Next node}
  N -->|question| Q
  N -->|end or exhausted| F[Completed]
```

## Node reference

Nodes can be nested in `group.nodes`, `path.answers`, and `if.then` or `if.else`. A branch can be a single node or an array. Portable documents use question keys; server flows use stored question IDs.

| Field | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `type` | string | required | `question`, `path`, `group`, `pool`, `adaptive`, `set`, `if`, `goto`, `break`, or `end`. |
| `label` | string | absent | Label on any node; must be unique within the compiled flow. |
| `question` | string or number | required for `question` and `path` | Question key or ID to ask. |
| `answers` | object | `{}` | On `path`, branch keys mapped to nodes or node arrays. |
| `nodes` | node array | `[]` | Children of a `group`. |
| `pool` | integer | required for `pool` and `adaptive` | Pool key or ID to expand. |
| `pick` | integer | all for `group` and `pool` | Number selected; `adaptive` requires a positive integer and stops at that count. |
| `shuffle` | boolean | true if `pick` is present, otherwise false | Controls order before drawing for `group` and `pool`. |
| `gotoLabel` | string | required for `goto` | Target label; missing targets and question-free jump loops are validation errors. |
| `set` | object | `{}` | For `set`, maps variable names to expressions evaluated in order. |
| `when` | string | required for `if` | Expression; truthy selects `then`, otherwise `else`. |
| `then`, `else` | node or array | absent | Conditional branches; omitted branch does nothing. |
| `start` | difficulty | `medium` | Initial level for `adaptive`; `very-easy`, `easy`, `medium`, `hard`, `very-hard`. IRT selection does not use this as an ability estimate. |
| `model` | string | levels behavior | `levels` or `irt`; unknown models fail validation. |
| `minItems` | integer | `1` | IRT early-stop minimum; positive integer. |
| `targetSe` | number | absent | Positive finite standard-error threshold for IRT early stopping. |
| `levels` | object | supplied by expansion | Expanded difficulty-to-question arrays; internal adaptive program input. |
| `seed` | number | supplied by expansion | Adaptive level-selection seed; expansion replaces an authored value with a generated seed. |
| `irt` | object | supplied by expansion | Question-keyed item parameters; expansion replaces a node's value with the supplied question parameter map. |

## Reproducible worked examples

The complete portable document below is the sequence example. It also supplies the questions and bank for each subsequent example: replace **only** `questionnaire.pool` with the indicated JSON array. Each resulting complete document was checked with `validateDocument` and returned `[]`. For each run, `prepareDocument(doc, 42)` expanded the flow, `createSession` used `2024-01-01T00:00:00Z`, and each answer used `2024-01-01T00:00:01Z`. The script answered `no` for `c` and `yes` for every other question. The result tables show selected final state fields, not the entire serialized state.

<!-- qml:questionnaire -->
```json
{
  "qml": "1.0",
  "questionnaire": {
    "name": "Flow examples",
    "type": "Questionnaire",
    "pool": [
      {"type": "question", "question": "a"},
      {"type": "group", "nodes": [
        {"type": "question", "question": "b"},
        {"type": "question", "question": "c"}
      ]}
    ]
  },
  "questions": [
    {"key": "a", "type": "Free-Text", "difficulty": "easy", "irt": {"a": 1, "b": -1}, "content": {"text": "a", "answers": [{"answerText": "yes", "isCorrect": true}]}},
    {"key": "b", "type": "Free-Text", "difficulty": "medium", "irt": {"a": 1, "b": 0}, "content": {"text": "b", "answers": [{"answerText": "yes", "isCorrect": true}]}},
    {"key": "c", "type": "Free-Text", "difficulty": "hard", "irt": {"a": 1, "b": 1}, "content": {"text": "c", "answers": [{"answerText": "yes", "isCorrect": true}]}},
    {"key": "d", "type": "Free-Text", "difficulty": "very-hard", "irt": {"a": 1, "b": 2}, "content": {"text": "d", "answers": [{"answerText": "yes", "isCorrect": true}]}},
    {"key": "e", "type": "Free-Text", "difficulty": "medium", "irt": {"a": 1, "b": 0.5}, "content": {"text": "e", "answers": [{"answerText": "yes", "isCorrect": true}]}}
  ],
  "pools": [{"key": 1, "name": "Bank", "questions": ["a", "b", "c", "d", "e"]}]
}
```

| Run | Seen in order | Final status | Score / maximum | Variables |
| --- | --- | --- | --- | --- |
| Sequence above | `a`, `b`, `c` | `completed` | 2 / 3 | `{}` |

To repeat the runs, save the document above as `flow.json` and use this TypeScript runner from the repository root. Replace the document's pool before each run. `adaptive` and `ability` are included when present; `questionId` and `response` in the recorded steps provide the actual order and answers.

```ts
import { readFileSync } from 'fs';
import { QmlEngine, validateDocument, prepareDocument, createSession, currentQuestion, answer } from './src/core';

async function run() {
  const doc = JSON.parse(readFileSync('flow.json', 'utf8'));
  const engine = new QmlEngine();
  const issues = validateDocument(engine, doc);
  if (issues.length) throw new Error(JSON.stringify(issues));
  const { program, question } = prepareDocument(doc, 42);
  const state = createSession(program, { now: new Date('2024-01-01T00:00:00Z') });
  while (currentQuestion(state) !== undefined) {
    const id = currentQuestion(state)!;
    await answer(engine, state, question(id), id === 'c' ? 'no' : 'yes', {
      now: new Date('2024-01-01T00:00:01Z'),
    });
  }
  console.log(JSON.stringify(state, null, 2));
}
run();
```

### Branches, jumps, variables and skip logic

Replace the pool with:

```json
[
  {"type":"path","question":"a","answers":{
    "yes":[{"type":"question","question":"b"},{"type":"break"},{"type":"question","question":"c"}],
    "default":{"type":"goto","gotoLabel":"finish"}
  }},
  {"type":"set","set":{"passed":"score >= 1"}},
  {"type":"if","when":"passed","then":{"type":"question","question":"d"},"else":{"type":"question","question":"e"}},
  {"type":"end","label":"finish"}
]
```

Observed: `a → b → d`; final state `status: "completed"`, `totalScore: 3`, `maxScore: 3`, `vars: {"passed": true}`. The `break` exits the current answer branch, so `c` is not asked. The `default` branch jumps straight to `finish`; `end` finishes the flow. A top-level `break` simply continues. `set` executes before the next question, and an `if` can skip a whole section.

```mermaid
flowchart TD
  A[Ask a] -->|yes| B[Ask b]
  B --> BR[break]
  BR --> SET[Set passed]
  SET --> IF{passed?}
  IF -->|true| D[Ask d]
  IF -->|false| E[Ask e]
  A -->|default| END[End]
  D --> END
  E --> END
```

A path checks keys in this order: exact normalized answer (case-insensitive, trimmed; any element for arrays), numeric comparison or inclusive range, grading outcome, then `default` or `*`. Comparisons such as `>=9` or `1..6` apply only when the normalized response is a number. Within each category, the first matching key in object order wins. `incorrect` also catches `partial`, `timeout`, and `skipped` if no exact outcome key exists; with no match execution continues after the path. Batch submission records missing on-path responses as skipped and ignores off-path submissions.

### Pool draw

```json
[{"type":"pool","pool":1,"pick":3}]
```

Observed: `a → e → c`; final state `status: "completed"`, `totalScore: 2`, `maxScore: 3`, `vars: {}`. The pool is shuffled and sliced before the session starts. Set `shuffle: false` to select the first members instead; omit `pick` to select all, in order unless explicitly shuffled. A draw cannot select more entries than the pool contains. Draws operate on pool entries, so avoid duplicate question references if uniqueness matters. Unlike adaptive `pick`, pool and group `pick` values are not validated as positive integers; use nonnegative integers to avoid JavaScript slice semantics producing surprising selections.

### Shuffled section

```json
[{"type":"group","pick":2,"nodes":[
  {"type":"question","question":"a"},
  {"type":"question","question":"b"},
  {"type":"question","question":"c"}
]}]
```

Observed: `c → a`; final state `status: "completed"`, `totalScore: 1`, `maxScore: 2`, `vars: {}`. This draws child nodes, which may themselves be groups or branches, not necessarily individual questions. Question option shuffling is a separate `content.shuffle` setting. The same seed reproduces expansion for unchanged inputs and execution order.

### Adaptive difficulty levels

```json
[{"type":"adaptive","pool":1,"pick":3,"start":"medium","model":"levels"}]
```

Observed: `b → c → e`; final state `status: "completed"`, `totalScore: 2`, `maxScore: 3`, `adaptive: {"0":{"asked":["b","c","e"],"level":"medium","current":"e"}}`. The correct `b` moves up to hard; incorrect `c` moves back to medium. Each item is used at most once in this adaptive node. When the target level is empty, the nearest nonempty level is selected; ties follow difficulty order. An unknown question difficulty is placed in medium.

```mermaid
stateDiagram-v2
  [*] --> Select: start level
  Select --> Ask: nearest nonempty level
  Select --> [*]: pick reached or no items
  Ask --> Select: correct, move up
  Ask --> Select: incorrect / partial / timeout / skipped, move down
  Ask --> Select: other outcome, keep level
```

### Adaptive IRT

```json
[{"type":"adaptive","pool":1,"pick":4,"model":"irt","minItems":2,"targetSe":0.9}]
```

Observed: `b → e`; final state `status: "completed"`, `totalScore: 2`, `maxScore: 2`, `ability: {"theta":0.7774539234278859,"se":0.8422692695582774}`, and `adaptive: {"0":{"asked":["b","e"],"level":"medium","current":"e"}}`. The estimate met the 0.9 threshold after two responses, before `pick` was reached. Without `targetSe`, only `pick` or exhaustion stops the node. IRT treats a result as correct when `maxScore > 0` and `score / maxScore >= 0.5`.

## IRT model and parameters

For ability `theta`, discrimination `a`, difficulty `b` and guessing parameter `c`, the core computes `L = 1 / (1 + exp(-a * (theta - b)))` and `P = c + (1 - c) * L`. It uses `a = 1` and `c = 0` when omitted. The derivative is `P' = a * (P - c) * (1 - P) / (1 - c)`, and item information is `(P')² / (P * (1 - P))` when `0 < P < 1`, otherwise zero. The next unasked item with greatest information at the current estimate is selected; ties retain the available-item order.

The ability estimate is a posterior weighted mean over `theta = -4, -3.9, ..., 4`, using a standard-normal prior proportional to `exp(-theta² / 2)` and the binary response likelihood. `se` is the weighted posterior standard deviation, not an inverse-information approximation. An estimate is created even before the first item; the current estimate is exposed as `ability.theta` and `ability.se` in session scope and state.

| Parameter | Type | Default | Constraint and effect |
| --- | --- | --- | --- |
| `a` | number | 1 | Finite and positive; discrimination. |
| `b` | number | required in explicit item parameters | Finite; difficulty. |
| `c` | number | 0 | Finite, `0 <= c < 1`; lower asymptote. |

For offline documents, set `irt` on each question as above. HTTP question creation and portable import reject question-level `irt`; on the server, use the calibration endpoint described in [question-bank calibration](/authoring/question-bank#calibration), which fits and stores `a` and `b` from completed-session data and skips items with insufficient observations. If an item has no explicit parameters, the runtime supplies `b` according to difficulty: very-easy `-2`, easy `-1`, medium `0`, hard `1`, very-hard `2`, with default `a=1`, `c=0`. Portable document preparation passes question-level parameters into pool expansion; setting `irt` on an adaptive node is not a substitute for question-level parameters in that path.

## Timing, completion and limits

| Setting or state | Type | Default | Effect |
| --- | --- | --- | --- |
| Question `timeLimit` | seconds | absent | If positive and no `timeSpent` is supplied, an answer received after limit × time factor plus two seconds gets outcome `timeout`; zero disables this check. |
| Session `timeLimit` | seconds | absent | A positive value makes `createSession` compute `expiresAt`; zero does not. `expire` marks an active session expired only after that time. |
| Session `timeFactor` | number | 1 | Multiplies both session and per-question limits. |
| Recorded steps | integer | 0 | At 1,000 recorded steps the engine completes, even if a jump could ask another question. |
| Adaptive `pick` | positive integer | required | Upper bound on questions asked by that adaptive node, not a guarantee of available items. |

Supplying `timeSpent` bypasses the core's elapsed-time timeout calculation; do not treat an untrusted client value as authoritative. The core `expire` operation must be called by the surrounding session service or application; elapsed time does not spontaneously mutate an in-memory object. A question-free jump loop, unknown target or invalid expression is rejected by flow validation; loops that ask a question can continue until their branch exits or the step cap is reached.
