# Core concepts

## Tenant and credentials

A tenant scopes platform data. An API key identifies an operator or tenant principal and carries a role; authorization depends on the route. Keep administrative API keys on a trusted server, not in browser code. See [tenants and keys](/platform/tenants-and-keys) and the [security model](/platform/security).

A session token is a separate credential returned when a respondent starts a session. Send it in `x-session-token` for that session's respondent routes. Treat it as a bearer secret; it is not an authoring API key. See [sessions](/delivery/sessions).

## Questions, questionnaires and versions

A question describes a prompt, its type, optional checking configuration and points. A questionnaire describes a flow through questions and can include settings such as passing criteria. A question can be reused by multiple questionnaires. [Question types](/authoring/question-types) describe response formats; [flows](/authoring/flows) describe question selection and branching.

Publishing creates or reuses a frozen snapshot of the current questionnaire and its referenced content. Starting a session also snapshots the current content, so edits made after publication can appear in later sessions even without another publish call. Existing sessions keep their version's question content, but some delivery and result settings are read from the current questionnaire. See [QML documents](/authoring/qml-document) and [sessions](/delivery/sessions).

## Sessions and answers

A session tracks a respondent's progress through a questionnaire. Each answer has a `userAnswer` whose shape depends on its question type. A grade can have outcome `correct`, `incorrect`, `partial`, `recorded`, `pending`, `timeout`, or `skipped`. A recorded response is not graded; pending work needs further grading. Scores and feedback are described in [scoring](/authoring/scoring), with review workflows in [manual review](/grading/manual-review).

## Outbox

The outbox stores integration delivery work for webhooks, xAPI and LTI grade delivery. Delivery can fail independently of the action that created the event. Operators can inspect and retry failed work; see [webhooks](/integrations/webhooks) and [webhook events](/reference/webhook-events).

## Glossary

| Term | Meaning |
| --- | --- |
| Question | A typed prompt and its grading configuration. |
| Questionnaire | A named flow and its delivery settings. |
| Pool | A reusable collection from which a flow may draw questions. |
| Version | A frozen published snapshot. |
| Session | A respondent's run of a questionnaire version. |
| Answer | A response to a question, with its grading result. |
| Outcome | Classification of a response, including pending and recorded states. |
| Outbox | Persisted integration delivery work. |

## Lifecycle

```mermaid
flowchart LR
  Q[Question] --> D[Questionnaire draft]
  D --> P[Publish]
  P --> V[Version snapshot]
  V --> S[Session]
  S --> A[Answer]
  A --> R[Result]
  R --> O[Outbox delivery]
```

An outbox delivery is independent of the synchronous session response. A downstream receiver should handle retries and duplicate delivery. See [webhooks](/integrations/webhooks).

## Common mistakes

| Mistake | Consequence | Correct approach |
| --- | --- | --- |
| Put an API key in player HTML | Anyone who can load the page can read it. | Keep staff keys server-side; use a session token for respondent requests. |
| Assume a recorded answer is wrong | Survey responses do not have a graded maximum. | Distinguish `recorded` from `incorrect`. |
| Change a question after publishing and expect a running session to change | Existing sessions use their snapshot for question content. | Update the content and start a new session; session start snapshots the current content. |
| Treat `pending` as a final grade | AI, manual or code grading may require review. | Check pending review before using the result as final. |
