# Exams and proctoring

Proctoring adds a client-supplied activity trail and optional device or IP continuity checks. It does not establish a respondent's identity or prove misconduct. Configure `proctoring` on the questionnaire before starting an exam.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `recordEvents` | boolean | false | Optional | Stores submitted activity events. |
| `lockDevice` | boolean | false | Optional | Binds guarded requests to the first device header. |
| `lockIp` | boolean | false | Optional | Binds guarded requests to the first request IP. |

```json
{"proctoring":{"recordEvents":true,"lockDevice":true,"lockIp":true}}
```

```mermaid
sequenceDiagram
  participant C as Respondent
  participant A as API
  participant R as Reviewer
  C->>A: Start session
  A-->>C: Session token and proctoring settings
  C->>A: Guarded request with token and device
  A-->>C: Bind first device and IP hashes
  C->>A: Submit activity events
  A-->>C: 204
  C->>A: Request from a different device
  A-->>C: 403 DEVICE_MISMATCH
  R->>A: Read integrity timeline
  A-->>R: Events and answer timestamps
```

## Submit events

`POST /sessions/:id/events` accepts a session token in `x-session-token` or a staff API key. It is device-guarded. A successful request returns **204 with an empty body**, including when recording is disabled. Clients must collect and send events; the [player](/delivery/player) buffers and batches them.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `id` | integer path parameter | required | Existing session | Selects session. |
| `events` | array | required | At most 100; empty is valid | Events in this batch. |
| `events[].type` | string | required | One of the types below | Activity category. |
| `events[].at` | string | required | ISO date string | Client-provided event time. |
| `events[].detail` | string | absent | At most 500 characters | Optional client-provided detail. |

| Accepted type | Meaning |
| --- | --- |
| `blur` | Window or element lost focus. |
| `focus` | Focus returned. |
| `visibility-hidden` | Page became hidden. |
| `visibility-visible` | Page became visible. |
| `paste` | Paste event. |
| `copy` | Copy event. |
| `fullscreen-exit` | Fullscreen exited. |
| `resize` | Window resized. |

```sh
curl -i "$API/sessions/$ID/events" -X POST \
  -H "x-session-token: $TOKEN" -H 'x-qml-device: device-A' \
  -H 'content-type: application/json' \
  -d '{"events":[{"type":"blur","at":"2026-01-01T12:00:00Z","detail":"window lost focus"}]}'
```

The local example returned `204 No Content`. Invalid batches return 400, an invalid token or lock mismatch 403, and an unknown session 404. See [errors](/reference/errors). Client event timestamps and contents are not independently verified.

## Read the integrity timeline

`GET /sessions/:id/integrity` requires reviewer role; a respondent session token alone is insufficient. Supply the numeric session ID; there is no request body. The response is an array sorted by the `at` string. Client events have `type`, `at` and nullable `detail`; server-generated lock mismatch events use `device-change` or `ip-change`, and saved answers appear as `answer` with `answerId`.

```sh
curl -s "$API/sessions/3/integrity" -H 'x-api-key: root-key'
```

Observed 200 after a blur and a device mismatch:

```json
[{"type":"blur","at":"2026-01-01T12:00:00Z","detail":"window lost focus"},{"type":"device-change","at":"2026-12-07T11:04:22.541Z","detail":null}]
```

A missing session returns 404; missing or insufficient staff authorization returns 401/403. A timestamp's ordering does not authenticate its source or accuracy.

## Device and IP lock

The first guarded respondent request after start binds each enabled lock to SHA-256 of `x-qml-device` or the Express request IP. A conditional database update binds only an unset hash. Each later guarded request must supply the same value; staff bypass the locks. A missing value or mismatch returns 403 `DEVICE_MISMATCH`; mismatches generate timeline events, whereas a missing value does not. The lock also applies to reading the session, answering, drafts, hints, submission, results and event submission.

Certificate issuance and media routes authenticate the session token but do not use the session device guard. Device and IP locks therefore do not cover those routes. The service reads the current questionnaire's proctoring configuration on guarded requests, so changing it can affect existing sessions.

The player stores a random device identifier in localStorage. Clearing storage, changing browser or device, a mobile network change, or proxy configuration changing the IP seen by the server can interrupt access. Configure your trusted proxy appropriately and plan a human recovery procedure. The IP hash and device hash are stable identifiers, not anonymity guarantees; IPs are often guessable.

### Live mismatch example

On a fresh local database, create question 1 as in the [survey example](/delivery/surveys#worked-example-two-completions). Staff creates and publishes the proctored questionnaire, then a respondent starts it:

```sh
curl -s "$API/questionnaires" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' -d '{"name":"Proctored","type":"PathBased","passPercentage":50,"pool":[{"type":"question","question":1}],"proctoring":{"recordEvents":true,"lockDevice":true,"lockIp":true}}'
curl -s "$API/questionnaires/2/publish" -X POST -H 'x-api-key: root-key'
curl -s "$API/sessions" -X POST -H 'content-type: application/json' -d '{"questionnaireId":2}'
# Extract ID and TOKEN; the first request binds device-A and the request IP.
curl -s "$API/sessions/$ID" -H "x-session-token: $TOKEN" -H 'x-qml-device: device-A'
curl -s -i "$API/sessions/$ID" -H "x-session-token: $TOKEN" -H 'x-qml-device: device-B'
```

The changed-device request returned 403:

```json
{"statusCode":403,"code":"DEVICE_MISMATCH","message":"Device or IP does not match"}
```

Use the events request above with device A before the mismatch to reproduce the timeline. IDs, times and tokens vary.

## Privacy and exam policy

Event details, answer timestamps, device hashes and IP hashes may be personal data. Minimize event details, tell respondents what is collected, restrict reviewer access, and define retention and deletion procedures; see [privacy](/platform/privacy). A client can omit, delay or falsify events and timestamps. Focus changes may be caused by accessibility tools or ordinary operating-system notifications.

QML does not monitor a camera, verify a person's identity, detect a second device, prove that a person is alone, or reliably detect cheating outside the browser. For high-stakes exams, combine these signals with identity verification, appropriate human supervision and a documented appeal and accessibility process. Do not treat an event or lock mismatch as proof of misconduct.
