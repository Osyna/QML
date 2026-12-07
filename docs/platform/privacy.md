# Privacy and retention

Tenant admins can export or erase a respondent by external user ID within the selected tenant. The root operator can select a tenant with `x-tenant-id`. These operations do not authenticate the respondent; verify their identity and authority outside QML before acting.

## Personal data inventory

The erasure column describes explicit user erasure; anonymization describes the scheduled retention job. Other arbitrary text or JSON supplied by integrators may contain personal data even when the schema does not identify it as such.

| Entity and column | Contains | Hashed? | Erased? | Anonymized? |
| --- | --- | --- | --- | --- |
| Session `userId` | External respondent identifier | No | Session deleted | Cleared for eligible completed sessions |
| Session `metadata`, `state`, `draft` | Integrator context, flow state, possibly personal answers | No | Session deleted | Metadata and state metadata cleared; other state and draft remain |
| Session `deviceHash`, `ipHash` | Device/IP fingerprints if enabled | Yes | Session deleted | Cleared |
| Session `tokenHash` | Session credential digest | SHA-256 | Session deleted | Remains |
| Answer `userId` | External respondent identifier | No | Matching answers deleted | Cleared for eligible session answers and old standalone answers |
| Answer `userAnswer`, `validationResult` | Responses and grading data, potentially personal | No | Matching answers deleted | Remain |
| Practice cards and sync cursor `userId` and records | User ID and practice history | No | Matching rows deleted | Not processed |
| Review grades, assignments, disputes and states | Grades, feedback and links to sessions or answers | No | Peer-authored grades, assignments and answer-linked moderation records removed | Not processed by anonymization |
| Media `userId`, `sessionId`, storage object | Owner, session link and uploaded content | No | Tombstoned, then storage deleted asynchronously | Not processed |
| Outbox `payload` | Event data, including possible user or session IDs | No | Matching `payload.data.userId` or `payload.data.sessionId` events deleted | Not processed |
| API key `hash`, `prefix` | Staff credential hash and identifying prefix | SHA-256 hash | Not part of respondent erasure | Not processed |

Hashes may still be personal data. Content, logs, backups and external webhook recipients require separate assessment. Export includes sessions and answers only; it is not an export of all tables.

## Worked export and erasure

This example creates a question, questionnaire and session in the default tenant. IDs, credentials and timestamps differ per installation. The setup uses a staff key so it remains valid when respondent identity tokens are configured.

```sh
API=http://localhost:3205
curl -s "$API/questions" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"type":"MCQ","points":1,"content":{"text":"Choose yes","answers":[{"id":"y","answerText":"Yes","isCorrect":true},{"id":"n","answerText":"No"}]}}'
curl -s "$API/questionnaires" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"name":"Privacy example","type":"PathBased","passPercentage":50,"pool":[{"type":"question","question":1}]}'
curl -s "$API/questionnaires/1/publish" -X POST -H 'x-api-key: root-key'
curl -s "$API/sessions" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"questionnaireId":1,"userId":"student-123","metadata":{"course":"math"}}'
```

In the observed run, these calls returned 201, 201, 200 and 201. The session was active and had ID 1.

### Export

`GET /users/:userId/export` requires an admin key and no request body.

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `userId` | path string | required | URL-encode special characters | Exact user ID in the selected tenant |
| `x-api-key` | header | required | Admin or root | Authorizes export |
| `x-tenant-id` | header | `default` for root | Existing tenant; root only | Selects root tenant |

```sh
curl -s -H 'x-api-key: root-key' http://localhost:3205/users/student-123/export
```

Observed 200:

```json
{"sessions":[{"tenantId":"default","id":1,"questionnaireId":1,"userId":"student-123","metadata":{"course":"math"},"versionId":1,"locale":null,"seed":1567253164,"deviceHash":null,"ipHash":null,"state":{"pc":0,"status":"active","attempts":0,"hints":[],"askedAt":"2026-12-07T11:04:45.891Z","totalScore":0,"maxScore":0,"pendingReview":0,"vars":{},"metadata":{"course":"math"},"adaptive":{}},"draft":null,"status":"active","totalScore":0,"maxScore":0,"passed":null,"version":0,"startedAt":"2026-12-07T11:04:45.000Z","completedAt":null}],"answers":[]}
```

`tokenHash` is excluded by the entity's default selection. No matching records returns 200 with `{"sessions":[],"answers":[]}`. Protect this response as sensitive data.

### Erase

`DELETE /users/:userId` requires an admin key, the same path and headers as export, and no body. It executes database operations in one transaction.

```sh
curl -s -X DELETE -H 'x-api-key: root-key' \
  http://localhost:3205/users/student-123
```

Observed 200:

```json
{"outbox":0,"standaloneAnswers":0,"practice":0,"review":0,"media":0,"sessions":1}
```

A subsequent export returned `{"sessions":[],"answers":[]}`. A second erasure returns zero counts when nothing remains; the `sessions` count counts sessions, not all affected rows.

| Count | Effect |
| --- | --- |
| `outbox` | Deletes tenant events whose `payload.data` names the user or a matched session |
| `standaloneAnswers` | Deletes matching user answers without a session |
| `practice` | Deletes user practice cards and sync cursors |
| `review` | Deletes peer-authored grades and session or answer-linked assignments, grades, disputes and states |
| `media` | Marks matching user or session media `deleting`, clears owner and session IDs |
| `sessions` | Purges session-dependent records and answers, then deletes sessions; count is sessions |

The session purger also removes session steps, quotas and integrity events. Media bytes are not deleted inside the database transaction.

```mermaid
flowchart LR
  Request[Admin erasure request] --> Tx[Database transaction]
  Tx --> Outbox[Matching outbox and standalone answers]
  Tx --> Practice[Practice records]
  Tx --> Review[Peer review records]
  Tx --> Media[Media tombstones]
  Tx --> Sessions[Session dependents, answers and sessions]
  Media --> Cleanup[Asynchronous storage cleanup]
```

| Status | Meaning |
| --- | --- |
| 200 | Export or erasure completed, including an empty match |
| 401 | Missing or invalid API key |
| 403 | Key has less than admin role |

### Media tombstones

Erasure and retention deletion change media to `deleting`, clear `userId` and `sessionId`, and set `deletedAt`. Cleanup selects tombstones older than 60 seconds and removes their local or S3 object before deleting the row. A cleanup is scheduled after 61 seconds; storage failures are logged and leave the row for later cleanup. Do not equate the erasure response with confirmed removal of every storage object or backup.

## Retention

| Setting | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `ANONYMIZE_AFTER_DAYS` | integer days | unset | Non-negative integer | Global anonymization age |
| `DELETE_AFTER_DAYS` | integer days | unset | Non-negative integer | Global deletion age |
| Tenant `anonymizeAfterDays` | integer days or null | global value | Non-negative on update | Overrides anonymization independently |
| Tenant `deleteAfterDays` | integer days or null | global value | Non-negative on update | Overrides deletion independently |

The in-process timer runs every 24 hours after application bootstrap, not immediately on startup. It processes each tenant, deletion before anonymization, in batches of 100. Only sessions with status `completed` and `completedAt` strictly older than the threshold qualify; active and expired sessions do not. Zero means older than the time of the job, not disabled.

For anonymization, QML clears session `userId`, `metadata`, `deviceHash`, `ipHash`, and `state.metadata`, plus `userId` on its answers. It also clears `userId` on old standalone answers based on `submittedAt`. Answer content, drafts, remaining session state, review, practice, media and outbox content are not scrubbed. The job only selects completed sessions for anonymization when at least one of the four session identity/context columns is non-null.

Deletion runs registered review, media and session purgers, then deletes session answers and sessions. It does not delete old standalone answers, and it does not purge outbox or practice data. Because anonymization removes identifiers, a later user-ID erasure may no longer locate anonymized records. Plan the retention schedule and external data lifecycle accordingly.

```mermaid
flowchart TD
  Tick[24-hour timer] --> Delete[Delete old completed sessions first]
  Delete --> Anon[Anonymize remaining eligible completed sessions]
  Anon --> Standalone[Clear user IDs on old standalone answers]
```

## GDPR operations

| Concern | QML operation | Operator responsibility |
| --- | --- | --- |
| Access | Tenant-scoped export of sessions and answers | Verify identity; collect other records and external copies |
| Erasure | Transactional erasure plus asynchronous media cleanup | Check storage cleanup, backups, logs, recipients and legal exceptions |
| Storage limitation | Scheduled tenant/global retention thresholds | Set policy, monitor jobs and handle data categories outside the job |

See [tenant settings](/platform/tenants-and-keys) and [database operations](/operations/database).
