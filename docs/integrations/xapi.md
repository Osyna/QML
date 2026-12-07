# xAPI

Configure an LRS to receive xAPI 1.0.3 statements when a session closes. `XAPI_ENDPOINT` is the LRS base URL (without `/statements`); `XAPI_AUTH` is required when the endpoint is configured and is copied verbatim to the Authorization header. `PUBLIC_URL` supplies the actor account home page and activity ID base; otherwise QML uses `http://localhost:$PORT` (default port 3000).

```mermaid
flowchart LR
  A[Session closes] --> B[Transactional outbox]
  B --> C[xAPI statements]
  C --> D[LRS]
```

For example, set `XAPI_ENDPOINT=https://lrs.example/xAPI`, `XAPI_AUTH='Basic ...'`, and `PUBLIC_URL=https://qml.example`. Completing a session queues a POST to `https://lrs.example/xAPI/statements` containing an array of statements. The LRS must accept `X-Experience-API-Version: 1.0.3`. The contract fixture exercises Ralph with a Basic-authenticated `/xAPI` endpoint and reads statements back; compatibility with other LRS deployments depends on their configuration.
| Variable | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `XAPI_ENDPOINT` | URL | unset | Base endpoint; omit `/statements` | Enables delivery. |
| `XAPI_AUTH` | string | unset | Required with endpoint | Sent verbatim as Authorization. |
| `PUBLIC_URL` | URL | `http://localhost:$PORT` | Public stable base recommended | Activity IDs and actor account homepage. |

For a local receiver at `http://127.0.0.1:3404`, set `XAPI_ENDPOINT=http://127.0.0.1:3404/xAPI` and `XAPI_AUTH='Basic dGVzdDp0ZXN0'`, start QML, create a one-question questionnaire, start a session as `alice`, and answer correctly. The receiver observed a POST to `/xAPI/statements` with `content-type: application/json`, `x-experience-api-version: 1.0.3`, and the configured Authorization header. Its complete JSON body was:

```json
[{"id":"50eab70e-926f-5f8c-b1b4-f025f8a31379","actor":{"objectType":"Agent","account":{"homePage":"http://localhost:3403","name":"alice"}},"verb":{"id":"http://adlnet.gov/expapi/verbs/answered"},"object":{"objectType":"Activity","id":"http://localhost:3403/questions/1","definition":{"type":"http://adlnet.gov/expapi/activities/cmi.interaction"}},"context":{"registration":"c38b8f95-a505-5a05-9501-8fcef5f07058"},"result":{"score":{"raw":1,"max":1,"scaled":1},"success":true,"response":"[\"a\"]"}},{"id":"48dfa6ab-3ee9-58dc-a592-dc944d0c0054","actor":{"objectType":"Agent","account":{"homePage":"http://localhost:3403","name":"alice"}},"verb":{"id":"http://adlnet.gov/expapi/verbs/completed"},"object":{"objectType":"Activity","id":"http://localhost:3403/questionnaires/1"},"context":{"registration":"c38b8f95-a505-5a05-9501-8fcef5f07058"},"result":{"completion":true}},{"id":"3d4c7c92-1ea6-5844-8132-8107d8b472ff","actor":{"objectType":"Agent","account":{"homePage":"http://localhost:3403","name":"alice"}},"verb":{"id":"http://adlnet.gov/expapi/verbs/passed"},"object":{"objectType":"Activity","id":"http://localhost:3403/questionnaires/1"},"context":{"registration":"c38b8f95-a505-5a05-9501-8fcef5f07058"},"result":{"success":true}}]
```

The local receiver accepted the request; it was not an LRS validation test. The separate Ralph contract fixture tests real LRS acceptance and readback.

## Statements

Each statement has a deterministic ID derived from the outbox delivery ID and its position, so a retry produces the same statement IDs. `actor` is an Agent with an account whose `homePage` is the public base and `name` is the session user ID, or `session:<id>` if absent. `context.registration` is a deterministic UUID derived from the session ID.

| Verb suffix | Object | Result |
| --- | --- | --- |
| `answered` | `<base>/questions/<questionId>`, cmi.interaction | Raw, maximum and scaled score; `success` from `isCorrect`; response string or JSON-serialized response. One per result step. |
| `completed` | `<base>/questionnaires/<questionnaireId>` | `{ "completion": true }` |
| `passed` or `failed` | Same questionnaire activity | `{ "success": true }` or `{ "success": false }`, only when pass state is not null. |

Verb IDs have prefix `http://adlnet.gov/expapi/verbs/`. The `completed` statement is also sent when a session expires, because the underlying completion event includes expiration. For a zero maximum score, scaled score is zero. Statements can include personal identifiers and responses; secure the LRS, transport and credentials. Review after completion does not generate updated xAPI statements. Outbox retry, retention, and administrative inspection are described in [webhooks](/integrations/webhooks).
