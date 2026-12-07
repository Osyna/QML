<div align="center">

<a href="https://osyna.github.io/QML/"><img src="docs/public/images/readme/banner.svg" alt="QML: quizzes, surveys and exams as data" width="100%"></a>

<p>
<a href="https://github.com/Osyna/QML/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Osyna/QML/ci.yml?branch=main&label=CI&style=flat-square"></a>
<a href="https://osyna.github.io/QML/"><img alt="Docs" src="https://img.shields.io/github/actions/workflow/status/Osyna/QML/docs.yml?branch=main&label=docs&style=flat-square"></a>
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6366f1?style=flat-square"></a>
<img alt="Node.js 22" src="https://img.shields.io/badge/node-22-339933?style=flat-square&logo=node.js&logoColor=white">
<img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white">
<img alt="SQLite or PostgreSQL" src="https://img.shields.io/badge/db-SQLite%20%7C%20PostgreSQL-4169e1?style=flat-square">
</p>

**[Documentation](https://osyna.github.io/QML/)** ·
**[Quick start](https://osyna.github.io/QML/guide/quickstart)** ·
**[Question types](https://osyna.github.io/QML/authoring/question-types)** ·
**[HTTP API](https://osyna.github.io/QML/reference/http-api)**

</div>

QML is a self-hosted engine for quizzes, exams and surveys. You describe questions and flows as JSON, drop a `<qml-player>` tag into any page, and get graded results back through the API, webhooks or your LMS.

<p align="center">
  <img src="docs/public/images/readme/player-demo.gif" alt="The QML player running a six-question quiz: multiple choice, ranking, image hotspot, slider, matching and NPS, ending on a scored results page" width="640">
</p>

<p align="center"><sub>Six question types, one embed, scored on the server. Recorded from a local instance.</sub></p>

## Why QML

- **Stop rebuilding quiz logic.** Scoring, partial credit, hints, retries, branching, random pools and adaptive difficulty are already in the engine, tested and documented.
- **Your content stays yours.** Questions are plain JSON in your own database (SQLite or PostgreSQL). Import and export QTI 2.1, GIFT, CSV and SCORM 1.2 instead of being locked into one LMS.
- **Fits the stack you already run.** One web component for the browser, a REST API with an OpenAPI spec and a typed TypeScript client for servers, signed webhooks for everything else.

## Try it in 60 seconds

```sh
git clone https://github.com/Osyna/QML.git && cd QML
npm ci
npm run start:dev          # API, player and studio on http://localhost:3000
```

In a second terminal, create a question and a questionnaire. Development mode has no `API_KEY`, so no key is needed:

```sh
curl -X POST localhost:3000/questions -H 'content-type: application/json' -d '{
  "type": "MCQ",
  "content": {
    "text": "Which planet is known as the Red Planet?",
    "answers": [
      { "id": "a", "answerText": "Venus" },
      { "id": "b", "answerText": "Mars", "isCorrect": true },
      { "id": "c", "answerText": "Jupiter" }
    ]
  }
}'

curl -X POST localhost:3000/questionnaires -H 'content-type: application/json' -d '{
  "name": "Space quiz", "type": "Questionnaire",
  "pool": [{ "type": "question", "question": 1 }]
}'
```

Then open:

| URL | What you get |
| --- | --- |
| http://localhost:3000/player/?questionnaire=1 | The quiz, ready to answer |
| http://localhost:3000/studio/ | The visual editor for questions and flows |
| http://localhost:3000/docs | Interactive OpenAPI explorer |

> [!WARNING]
> Without `API_KEY`, every request gets administrator access. That is for local development only; see [security](https://osyna.github.io/QML/platform/security) before deploying.

## Embed it anywhere

```html
<script type="module" src="https://your-qml-host/player/qml-player.js"></script>

<qml-player api="https://your-qml-host" questionnaire="1"
            style="--qml-accent: #4f46e5"></qml-player>
```

The player starts a session, renders each question, sends answers and shows results. It emits `qml-start`, `qml-answer` and `qml-complete` events, is keyboard and screen-reader friendly (axe-checked across all 25 types in both themes), and supports English and French. When the session finishes, your server gets a signed `session.completed` webhook with the score and every answer.

## What's inside

<table>
<tr>
<td width="33%" valign="top">

### ✏️ Author
25 question types, branching flows, random pools, IRT adaptive testing, expressions and answer piping, hints with point costs, a question bank with review states and duplicate detection, and AI-drafted questions.

</td>
<td width="33%" valign="top">

### 🚀 Deliver
Embeddable player, resumable sessions with drafts, exam windows, time limits and attempt limits, integrity events for proctoring, survey quotas, spaced-repetition practice, media uploads and verifiable certificates.

</td>
<td width="33%" valign="top">

### ✅ Grade
Automatic scoring with partial credit, manual review queues, moderation and peer review, AI grading and transcription through any OpenAI-compatible API, and code questions run in a sandbox or on Judge0.

</td>
</tr>
<tr>
<td valign="top">

### 🔌 Integrate
LTI 1.3 launch and grade passback (tested against Moodle), xAPI statements, signed webhooks with retries, SCORM 1.2 packages, and QTI, GIFT and CSV import and export.

</td>
<td valign="top">

### 📊 Analyse
Completion and pass rates, item difficulty and discrimination, answer distributions, time per question, drop-off by step, survey reports, and per-question statistics in the bank.

</td>
<td valign="top">

### 🏢 Operate
Multi-tenant API keys, GDPR export and erasure, retention rules, Prometheus metrics, structured logs, idempotent writes, and Redis for running several instances.

</td>
</tr>
</table>

<details>
<summary><b>All 25 question types</b></summary>

<br>

| Choice | Text and numbers | Order and pairs | Scales | Rich input |
| --- | --- | --- | --- | --- |
| MCQ | Free-Text | Ranking | Slider | Hotspot |
| Yes-No | Fill-in-the-Blank | Matching | Rating | Code |
| Dropdown | Numeric | Drag-and-Drop | NPS | Media-Response |
| Picture-Choice | Math | Matrix | Likert | File-Upload |
| Demographic | Date, Email | | Semantic-Differential | Statement |

Each one has a field reference and a validated example in the [question type docs](https://osyna.github.io/QML/authoring/question-types).

</details>

## How it fits together

```mermaid
flowchart LR
  studio["Studio<br/>(browser editor)"] -->|REST| api
  author["Your backend<br/>(TypeScript client)"] -->|REST| api
  api["QML API<br/>NestJS"] --- db[("SQLite or<br/>PostgreSQL")]
  player["qml-player<br/>on your site"] -->|sessions| api
  lms["Moodle / any LTI 1.3 LMS"] -->|launch| api
  api -->|grades| lms
  api -->|signed webhooks| hooks["Your services"]
  api -->|xAPI| lrs["LRS"]
  core["Core engine<br/>(no framework, runs offline)"] -.-> api
  core -.-> player
```

The same engine scores answers on the server and runs documents fully offline in the player, so a quiz behaves the same in both places.

## Built to be trusted

| Area | Evidence |
| --- | --- |
| Load test | 3,211 sessions in 20 s on PostgreSQL 16 with 50 connections, 0 errors; answer p95 216 ms ([details](https://osyna.github.io/QML/operations/performance)) |
| Webhooks | Outbox with retries; after a receiver outage every event arrived exactly once |
| Tests | Unit, property-based and end-to-end suites on SQLite and PostgreSQL in CI, plus contract tests against real Moodle, Ralph and Ollama |
| Docs | A CI check fails the build when a route, environment variable, error code, question type or webhook event is undocumented |

## Documentation

| Start here | Build | Run in production |
| --- | --- | --- |
| [Introduction](https://osyna.github.io/QML/guide/introduction) | [QML documents](https://osyna.github.io/QML/authoring/qml-document) | [Deployment](https://osyna.github.io/QML/operations/deployment) |
| [Quick start](https://osyna.github.io/QML/guide/quickstart) | [Flows and adaptive testing](https://osyna.github.io/QML/authoring/flows) | [Configuration](https://osyna.github.io/QML/operations/configuration) |
| [Core concepts](https://osyna.github.io/QML/guide/concepts) | [Player](https://osyna.github.io/QML/delivery/player) | [Docker](https://osyna.github.io/QML/operations/docker) |
| [Architecture](https://osyna.github.io/QML/guide/architecture) | [Webhooks](https://osyna.github.io/QML/integrations/webhooks) | [Security](https://osyna.github.io/QML/platform/security) |

The repository also ships [example HTTP requests](examples.http) and the generated [OpenAPI document](openapi.json).

## Contributing

Issues and pull requests are welcome. The [development guide](https://osyna.github.io/QML/contributing/development) covers setup, and [testing](https://osyna.github.io/QML/contributing/testing) lists the checks CI runs. When reporting a bug, include the request, the response body and your database type.

## License

[MIT](LICENSE)
