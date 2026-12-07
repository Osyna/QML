# LTI 1.3

QML acts as an LTI 1.3 resource-link tool. Register each platform and expose a stable `PUBLIC_URL` reachable by the platform and learners. `GET /lti/config` is public and returns `loginUrl`, `launchUrl`, and `jwksUrl` for tool registration.

```mermaid
sequenceDiagram
  participant LMS
  participant QML
  LMS->>QML: Login initiation
  QML-->>LMS: Redirect with state and nonce
  LMS->>QML: Signed launch and state
  QML-->>LMS: Redirect to player
  QML->>LMS: AGS score on completion
```

## Platform registration

| Route | Authorization | Result |
| --- | --- | --- |
| `POST /lti/platforms` | admin | 201 registered platform |
| `GET /lti/platforms` | admin | 200 tenant-scoped list, standard pagination |
| `GET /lti/platforms/:id` | admin | 200 platform or 404 |
| `PATCH /lti/platforms/:id` | admin | 200 updated platform or 404 |
| `DELETE /lti/platforms/:id` | admin | 200 or 404 |
| `GET /lti/login` | public | 302 OIDC authorization redirect |
| `POST /lti/login` | public | Same redirect with form body |
| `POST /lti/launch` | public | 302 to player with session token |

Create requires string `issuer` and `clientId`, URL strings `authLoginUrl`, `authTokenUrl`, `jwksUrl`, and a string array `deploymentIds`. Optional `defaultQuestionnaireId` is a positive integer. PATCH accepts the same fields optionally.
| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `issuer` | string | required | Exact platform issuer | Matches login and launch issuer. |
| `clientId` | string | required | Exact platform client ID | Matches launch audience. |
| `authLoginUrl` | URL | required | Protocol required | OIDC authorization endpoint. |
| `authTokenUrl` | URL | required | Protocol required | AGS token endpoint. |
| `jwksUrl` | URL | required | Protocol required | Platform signing keys. |
| `deploymentIds` | string array | required | Includes launch deployment ID | Restricts deployments. |
| `defaultQuestionnaireId` | integer | unset | At least 1 | Fallback questionnaire. |
| `limit` | integer | 100 | 1–500 | Maximum list rows. |
| `offset` | integer | 0 | Nonnegative | List offset, ignored with cursor. |
| `cursor` | integer | unset | Nonnegative | List rows with IDs greater than cursor. |

All platform routes require an admin API key and operate in its tenant. POST returns 201, list/get/patch return 200, and DELETE returns 200 with an empty body. Invalid input returns 400, an unknown ID 404, missing credentials 401, and insufficient role 403.

The following complete sequence was observed on a fresh instance; use actual values from the LMS rather than these examples.

```sh
export QML_URL=http://localhost:3403 ADMIN_KEY=root-key
curl -sS "$QML_URL/lti/config"
curl -sS -X POST "$QML_URL/lti/platforms" -H "x-api-key: $ADMIN_KEY" \
 -H 'content-type: application/json' \
 -d '{"issuer":"https://lms.example","clientId":"client-id","authLoginUrl":"https://lms.example/auth","authTokenUrl":"https://lms.example/token","jwksUrl":"https://lms.example/jwks","deploymentIds":["deployment-id"],"defaultQuestionnaireId":1}'
curl -sS "$QML_URL/lti/platforms" -H "x-api-key: $ADMIN_KEY"
curl -sS "$QML_URL/lti/platforms/1" -H "x-api-key: $ADMIN_KEY"
curl -sS -X PATCH "$QML_URL/lti/platforms/1" -H "x-api-key: $ADMIN_KEY" \
 -H 'content-type: application/json' -d '{"deploymentIds":["deployment-id","second"]}'
curl -sS -X DELETE "$QML_URL/lti/platforms/1" -H "x-api-key: $ADMIN_KEY"
```

Config returned 200:

```json
{"loginUrl":"http://localhost:3403/lti/login","launchUrl":"http://localhost:3403/lti/launch","jwksUrl":"http://localhost:3403/.well-known/jwks.json"}
```

POST returned 201, and GET returned the same object; list wrapped it in an array:

```json
{"issuer":"https://lms.example","clientId":"client-id","authLoginUrl":"https://lms.example/auth","authTokenUrl":"https://lms.example/token","jwksUrl":"https://lms.example/jwks","deploymentIds":["deployment-id"],"defaultQuestionnaireId":1,"tenantId":"default","id":1}
```

PATCH returned that object with `deploymentIds` set to `["deployment-id","second"]`; DELETE returned an empty body. `GET /lti/config` is public and uses `PUBLIC_URL`, falling back to localhost and the configured port.

## Login and launch requests

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `iss` | string | required | Must identify one registered platform | Selects issuer. |
| `login_hint` | string | required | Platform supplied | Forwarded to authorization endpoint. |
| `target_link_uri` | string | required | Platform supplied | Required in login input; QML uses its configured launch URL as the redirect URI instead. |
| `client_id` | string | unset | Must match registration if supplied | Disambiguates issuer. |
| `lti_deployment_id` | string | unset | Must match registration if supplied | Validates deployment. |
| `lti_message_hint` | string | unset | Platform supplied | Forwarded when present. |
| `state` | string | required for launch | Signed and unexpired | Binds launch to login. |
| `id_token` | string | required for launch | Signed LTI JWT | Supplies platform claims. |

For an actual LMS launch, the browser follows the returned redirects; these forms illustrate the wire format, not a way to forge a launch:

```sh
curl -iG "$QML_URL/lti/login" --data-urlencode 'iss=https://lms.example' \
 --data-urlencode 'login_hint=learner' --data-urlencode "target_link_uri=$QML_URL/lti/launch" \
 --data-urlencode 'client_id=client-id'
curl -i -X POST "$QML_URL/lti/login" --data-urlencode 'iss=https://lms.example' \
 --data-urlencode 'login_hint=learner' --data-urlencode "target_link_uri=$QML_URL/lti/launch"
curl -i -X POST "$QML_URL/lti/launch" --data-urlencode "state=$STATE" --data-urlencode "id_token=$ID_TOKEN"
```

Successful requests return 302 and a `Location` header, not JSON. Login with an unknown or ambiguous platform returns 400; invalid or replayed launch credentials return 401. Missing or invalid input returns 400.


```sh
curl -sS -X POST "$QML_URL/lti/platforms" -H "x-api-key: $ADMIN_KEY" \
 -H 'content-type: application/json' -d '{"issuer":"https://lms.example","clientId":"client-id","authLoginUrl":"https://lms.example/auth","authTokenUrl":"https://lms.example/token","jwksUrl":"https://lms.example/jwks","deploymentIds":["deployment-id"],"defaultQuestionnaireId":1}'
```

The platform initiates login with `iss`, `login_hint`, `target_link_uri` and optionally `client_id`, `lti_deployment_id`, and `lti_message_hint`. QML redirects to the platform authorization endpoint with a ten-minute signed state and nonce. The form POST launch supplies `state` and `id_token`. QML validates RS256 signature via platform JWKS, issuer, audience, deployment, expiry, nonce, version and message type, and consumes the nonce once. Unknown platform is 400; invalid or replayed launch is 401. Only `LtiResourceLinkRequest` is accepted; deep-linking requests are not implemented. The questionnaire comes from custom claim `questionnaire_id` or the registered default. The resulting player redirect contains the session token in its query string: protect URLs and logs accordingly.

Set a stable `LTI_STATE_SECRET` shared by all instances. A comma-separated rotation list signs with the first secret and verifies against each; retain the old secret at least through the ten-minute launch window. If unset, each process generates a random secret, so restarts and multiple instances can invalidate in-flight launches. Configure persistent [signing keys](/operations/rotation) for the public JWKS and AGS client assertions.

## Grade passback

When the launch includes an AGS line item and score scope, session completion creates an LTI outbox delivery. QML exchanges a signed client assertion for an access token and posts `scoreGiven`, `scoreMaximum`, `userId`, timestamp, `activityProgress: Completed`, and `gradingProgress: PendingManual` or `FullyGraded` to the line item's `/scores` endpoint. Manual review does not emit another completion event, so this implementation does not automatically send a revised grade afterward. Inspect [outbox](/integrations/webhooks) for delivery failures.

## Moodle setup

The contract fixture configures Moodle's external tool for LTI 1.3 with QML login, launch and JWKS URLs; enables accepting grades and grade synchronization; creates a course activity; and enrolls a student. Register Moodle's issuer, client ID, authorization URL, token URL, JWKS URL and deployment ID in QML, with a default questionnaire. Launch the activity as the student and inspect the Moodle gradebook after completing it. The fixture obtains Moodle's values from its tool configuration rather than hard-coding them.
1. In Moodle site administration, register a preconfigured external tool using LTI 1.3. Set the tool URL and redirection URI to QML's launch URL, initiation URL to its login URL, and key type to a public keyset URL using QML's JWKS URL.
2. Enable acceptance of grades and grade synchronization. Copy Moodle's platform issuer, client ID, authentication request URL, access token URL, public keyset URL, and deployment ID from its tool details.
3. Register those platform values in QML with the API example above and set `defaultQuestionnaireId` to a published questionnaire.
4. Add the configured external tool as an activity in a course, enable grade acceptance, enroll a student, and launch the activity as that student.
5. Complete the questionnaire and check the activity gradebook. For a failed passback, inspect the LTI outbox row and verify line-item scope and token endpoint connectivity.


Moodle must be able to fetch the QML public JWKS, and QML must reach Moodle's JWKS and token endpoints. The isolated contract fixture removes the Docker `172.16.0.0/12` range from Moodle's blocked hosts and allows the QML port; private-address protections can otherwise block JWKS retrieval. Do not copy this broad exception into production: use routable HTTPS and a narrowly scoped network policy. Check issuer, client/deployment IDs, clock synchronization, state secret, JWKS reachability, and outbox errors when launch or passback fails.

If Moodle reports a JWKS fetch failure or an apparent 404, check its cURL security settings as well as the URL: the contract environment found that blocked private Docker addresses or an unapproved QML port prevented retrieval. A URL that works in your browser may still be inaccessible from Moodle's container.
