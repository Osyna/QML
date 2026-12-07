# User tokens

A user token is an HS256 JWT your backend signs to assert a respondent's external identity. It is not a staff API key or the separate session access token. Keep `USER_TOKEN_SECRET` on trusted servers only; never let a browser choose its own subject or sign a token.

```mermaid
sequenceDiagram
  participant Browser
  participant Backend as Your backend
  participant QML
  Browser->>Backend: Authenticate to your application
  Backend->>Backend: Sign JWT for authenticated subject
  Backend-->>Browser: Short-lived user token
  Browser->>QML: Start session with userToken
  QML-->>Browser: Session and separate session token
  Browser->>QML: Practice request with x-qml-user-token
```

## Claims and verification

| Claim | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `sub` | string | none | Required, nonempty | Respondent ID for sessions and practice. |
| `tenantId` | string | absent | If present in practice, nonempty; must not conflict with a non-root staff key | Practice adopts this tenant. Session creation ignores this claim and adopts the questionnaire's tenant. |
| `exp` | number | absent | Finite Unix seconds; checked with 60 seconds of clock skew | Expiration; optional in verifier, but issuers should always set it. |
| `nbf` | number | absent | Finite Unix seconds; checked with 60 seconds of clock skew | Earliest acceptance time. |
| `iat` | number | absent | Not checked by the verifier | Informational issuance time. |
| Other claims | any | absent | Not validated for identity | No issuer or audience validation is performed. |

The header algorithm must be `HS256`; verification pins the algorithm rather than trusting the header. The verifier checks the HMAC with a timing-safe comparison. There is no individual token revocation or built-in issuer/audience check; choose short expirations and protect your issuing endpoint. A token without `exp` does not expire through this verifier.

## Generate a token

Set the same high-entropy secret in the issuer and API. For a local demonstration only, start the API with `USER_TOKEN_SECRET=example-secret` and export that value before running either example. Never use this example secret in production. Each program prints a token for the same subject and a one-hour lifetime.

::: code-group

```js [Node.js]
const { createHmac } = require('node:crypto');
const secret = process.env.USER_TOKEN_SECRET;
if (!secret) throw new Error('USER_TOKEN_SECRET is required');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const input = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'learner-42', iat: now, exp: now + 3600 })}`;
const signature = createHmac('sha256', secret).update(input).digest('base64url');
console.log(`${input}.${signature}`);
```

```python [Python]
import base64, hashlib, hmac, json, os, time

def encode(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()

def json_part(value):
    return encode(json.dumps(value, separators=(',', ':')).encode())

secret = os.environ['USER_TOKEN_SECRET'].encode()
now = int(time.time())
header = json_part({'alg': 'HS256', 'typ': 'JWT'})
payload = json_part({'sub': 'learner-42', 'iat': now, 'exp': now + 3600})
input = f'{header}.{payload}'
signature = encode(hmac.new(secret, input.encode(), hashlib.sha256).digest())
print(f'{input}.{signature}')
```

:::

JWT payloads are encoded, not encrypted. Use a stable opaque subject rather than embedding private personal information. To select a non-default practice tenant, add its ID as `tenantId` to the payload; obtain it from your trusted account mapping.

Save either example as a file, run it from your trusted backend, and assign its output for the curl examples below, for example `TOKEN=$(node issue-token.js)`. Treat the shell variable as a credential and clear it after the demonstration.

## Use the identity

### Session start

`POST /sessions` is public. Supply the JWT in the JSON body; a valid `userToken` takes precedence over `userId`. The service uses its subject as the session's `userId`, which is used by per-user attempt and active-session limits and later staff privacy operations. The returned `token` is a different credential, sent as `x-session-token` for respondent access to that session.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `questionnaireId` | integer | none | Required; identifies an available questionnaire | Chooses questionnaire and its tenant. |
| `userToken` | string | absent | Valid HS256 token and configured secret | Binds the session to its `sub`. |
| `userId` | string | absent | Maximum 255 characters; anonymous callers cannot self-declare it when the secret is configured | Staff may supply an ID directly; token wins when both are supplied. |
| `locale` | string | absent | Language-tag pattern | Selects content and default feedback; see [localization](/platform/localization). |

```bash
curl -X POST http://localhost:3203/sessions \
  -H 'Content-Type: application/json' \
  -d "{\"questionnaireId\":1,\"userToken\":\"$TOKEN\"}"
```

This needs an existing available questionnaire. Without one, the local instance returned:

```json
{"message":"Questionnaire with ID 1 not found","error":"Not Found","statusCode":404}
```

A successful start returns 201 and a session including its separate session token; the full session shape and lifecycle are in [sessions](/delivery/sessions). A missing or invalid questionnaire is 404; malformed body is 400; an invalid signed token is 403; a supplied token with no configured secret is 400. If the secret is configured, an anonymous self-declared `userId` is rejected with 403 `USER_TOKEN_REQUIRED`. When no secret is configured, unsigned `userId` is accepted, so do not rely on it as proof of identity.

### Practice

`GET /practice/stats` is public but requires a valid `x-qml-user-token`, unless a staff key supplies `userId` in the query. The same header identity is used by the practice sync, next and answer operations; see [practice](/delivery/practice).

| Input | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `x-qml-user-token` | string | absent | HS256 token with nonempty `sub` and optional valid `tenantId` | Authenticates respondent and optionally chooses practice tenant. |
| `userId` query | string | absent | Only effective with a staff key | Staff-selected identity takes precedence over a token. |

With the local example server and a token from either generator:

```bash
curl http://localhost:3203/practice/stats \
  -H "x-qml-user-token: $TOKEN"
```

Observed response, HTTP 200 for a new subject:

```json
{"due":0,"retention":0,"streak":0}
```

Missing token or secret returns 401 `A valid user token is required`. Bad signatures, malformed tokens, expired tokens and invalid identity or tenant conflicts return 401 `Invalid user token`; invalid query fields return 400. A valid signature alone does not authenticate your own application's user: authenticate before issuing it.

## Rotation and privacy

Rotate `USER_TOKEN_SECRET` on all API instances and issuers together. There is no previous-secret overlap in this verifier, so rotation immediately invalidates outstanding user tokens; issue new tokens after cutover. It does not by itself revoke existing session tokens. Protect logs, browser storage and transport as for any bearer credential, and use TLS. For export and erasure, see [privacy](/platform/privacy); for credentials and isolation, see [security](/platform/security).
