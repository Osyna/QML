# Introduction

QML is a JSON-based questionnaire engine with a NestJS HTTP API, a browser player and a visual authoring studio. It supports questionnaires, surveys and exams. Start with the [quick start](/guide/quickstart), then read the [concepts](/guide/concepts) and [architecture](/guide/architecture).

## Author and deliver

Define [QML documents](/authoring/qml-document) using the supported [question types](/authoring/question-types), [flows and adaptive testing](/authoring/flows), [expressions and piping](/authoring/expressions), and [scoring and feedback](/authoring/scoring). The [studio](/authoring/studio), [question bank](/authoring/question-bank), and [AI question generation](/authoring/ai-generation) support authoring. [Import and export](/authoring/import-export) covers QTI, GIFT, CSV and SCORM.

A [session](/delivery/sessions) delivers a published questionnaire to a respondent. Use the [player](/delivery/player) to embed it, [surveys and quotas](/delivery/surveys) for survey collection, and [exam and proctoring settings](/delivery/proctoring) for assessments. Other delivery features include [practice](/delivery/practice), [media uploads](/delivery/media), and [certificates](/delivery/certificates).

## Grade and integrate

Grading supports [manual review](/grading/manual-review), [moderation and peer review](/grading/moderation), [AI grading and transcription](/grading/ai-grading), and [code questions](/grading/code-questions). Integrate through [webhooks](/integrations/webhooks), [LTI](/integrations/lti), [xAPI](/integrations/xapi), and [analytics](/integrations/analytics).

## Operate and extend

Read about [tenants and keys](/platform/tenants-and-keys), [respondent identity](/platform/user-tokens), [security](/platform/security), [privacy](/platform/privacy), and [localization](/platform/localization). For deployment see [configuration](/operations/configuration), [Docker](/operations/docker), and [scaling with Redis](/operations/scaling). The [core engine](/sdk/core), [client](/sdk/client), and [player package](/sdk/player) are available separately.

## Capability map

| Area | Capability | Documentation |
| --- | --- | --- |
| Authoring | Portable documents, question definitions and their validation | [QML documents](/authoring/qml-document), [question types](/authoring/question-types) |
| Authoring | Branches, random pools, adaptive levels and item response theory | [Flows and adaptive testing](/authoring/flows) |
| Authoring | Expressions, variables and response piping | [Expressions and piping](/authoring/expressions) |
| Authoring | Points, hints and feedback | [Scoring and feedback](/authoring/scoring) |
| Authoring | Browser editor and reusable content | [Studio](/authoring/studio), [question bank](/authoring/question-bank) |
| Authoring | Draft questions from text through an AI provider | [AI question generation](/authoring/ai-generation) |
| Content exchange | QML, QTI, GIFT and CSV; SCORM packages | [Import and export](/authoring/import-export) |
| Delivery | Start and resume runs, submit answers and retrieve results | [Sessions](/delivery/sessions) |
| Delivery | Browser component, including local document execution | [Player](/delivery/player) |
| Delivery | Survey quotas and piping | [Surveys](/delivery/surveys) |
| Delivery | Exam windows, attempts and integrity events | [Exams and proctoring](/delivery/proctoring) |
| Delivery | Review scheduling, uploads and credentials | [Practice](/delivery/practice), [media](/delivery/media), [certificates](/delivery/certificates) |
| Grading | Human review, moderation and peer assessment | [Manual review](/grading/manual-review), [moderation](/grading/moderation) |
| Grading | AI evaluation, transcription and sandboxed code | [AI grading](/grading/ai-grading), [code questions](/grading/code-questions) |
| Integration | Event delivery and learning-system integration | [Webhooks](/integrations/webhooks), [LTI](/integrations/lti), [xAPI](/integrations/xapi) |
| Reporting | Item analysis and survey reports | [Analytics](/integrations/analytics) |
| Platform | Tenant isolation, API keys and respondent identity | [Tenants and keys](/platform/tenants-and-keys), [user tokens](/platform/user-tokens) |
| Platform | Security, data export and erasure, translated content | [Security](/platform/security), [privacy](/platform/privacy), [localization](/platform/localization) |
| Operations | Configuration, persistent storage, observability and scaling | [Configuration](/operations/configuration), [database](/operations/database), [observability](/operations/observability), [Redis scaling](/operations/scaling) |
| Client libraries | Engine, typed HTTP client and browser component | [Core](/sdk/core), [client](/sdk/client), [player package](/sdk/player) |

## Choose an integration

Use the HTTP API when a server should persist versions and respondent sessions. Embed the player when the built-in respondent interface fits; it calls the API without exposing an authoring key. For offline execution or a custom interface, use the framework-free core engine with a portable document. The [architecture](/guide/architecture) describes the boundaries and the [quick start](/guide/quickstart) shows a complete API session.

Publishing sets the questionnaire to published and creates or reuses a snapshot. Starting a session also snapshots the current content, including edits made since publishing; existing sessions retain their version's question content. A session can produce graded, recorded or pending answers, and integrations can deliver resulting events asynchronously.

::: warning
Keep operator and author API keys in trusted server environments. A respondent session token is a separate secret and must be protected as well. See the [security model](/platform/security).
:::
