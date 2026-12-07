# Certificates

A completed session with `passed: true` and a completion timestamp is eligible for an Open Badges 3-style verifiable credential. A pending, failed, expired or otherwise ineligible session cannot be issued one.

## Issue and verify

| Route | Access and response |
| --- | --- |
| `GET /sessions/:id/certificate` | Session token or staff key. Returns `{jwt, credential}`; 409 `NOT_ELIGIBLE` when not eligible. |
| `GET /certificates/:sessionId` | Public. Returns `{valid, credential}`; invalid sessions return `{valid:false, credential:null}`. |
| `POST /certificates/verify` | Public, body `{jwt: string}`. Returns 200 `{valid:true, credential}` or `{valid:false, reason:"invalid"|"revoked"}`. |
| `GET /.well-known/jwks.json` | Public signing-key set for signature verification. |

```sh
curl "$API/sessions/$ID/certificate" -H "x-session-token: $TOKEN"
curl -X POST "$API/certificates/verify" -H 'content-type: application/json' \
  -d "$(jq -n --arg jwt "$JWT" '{jwt:$jwt}')"
curl "$API/certificates/$ID"
```

The JWT is an EdDSA-signed compact JWS with a `kid` header. Claims include `iss`, `sub`, `jti`, `nbf` and `vc`. The credential has issuer, achievement, completion date and percentage result. Identified users are represented by an HMAC-SHA256 identity hash, using `CERT_IDENTITY_SALT` if configured or the signing private key bytes otherwise; anonymous subjects use the session ID. `CERT_ISSUER_NAME` defaults to `QML`. `PUBLIC_URL` determines issuer and credential URLs.

| Claim | Meaning |
| --- | --- |
| `iss` | Configured public base URL. |
| `sub` | Hashed respondent identifier, or the anonymous session identifier. |
| `jti` | Public certificate URL for the session. |
| `nbf` | Earliest valid time, in Unix seconds. |
| `vc` | Credential document, including the achievement and result. |

Decoded from a locally issued credential (the key ID changes with the key):

```json
{"alg":"EdDSA","typ":"JWT","kid":"eddsa-8c57ddb7-7062-44ea-98c6-6e7d26d59c1b"}
```

```json
{"iss":"http://localhost:3501","sub":"sha256$bef716e836da711d129263a32e985921e42db1d6aa15770e4e8368dea579781f","jti":"http://localhost:3501/certificates/1","nbf":1796641516,"vc":{"@context":["https://www.w3.org/ns/credentials/v2","https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json"],"type":["VerifiableCredential","OpenBadgeCredential"],"id":"http://localhost:3501/certificates/1","issuer":{"id":"http://localhost:3501","type":"Profile","name":"QML"},"validFrom":"2026-12-07T11:05:16.836Z","credentialSubject":{"type":"AchievementSubject","identifier":[{"type":"IdentityObject","identityHash":"sha256$bef716e836da711d129263a32e985921e42db1d6aa15770e4e8368dea579781f","hashed":true,"identityType":"identifier"}],"achievement":{"id":"http://localhost:3501/questionnaires/1","type":"Achievement","name":"Delivery example","criteria":{"narrative":"Score at least 50%"}},"result":[{"type":"Result","value":"100"}]}}}
```

The public GET and online verification both returned 200 with `{ "valid": true, "credential": ... }`, where `credential` was exactly the `vc` object above. The issue response contains that object in `credential` and the compact signed string in `jwt`; the signature and token vary with the installation.

| Request input | Rule |
| --- | --- |
| `id`, `sessionId` | Integer session ID in the path. |
| `x-session-token` | Required for issuance unless authenticated as staff. |
| `jwt` | Required string in the JSON verification request. |

Issuance returns 403 for a missing or invalid session token, 404 for a missing session, and 409 `NOT_ELIGIBLE` when eligibility fails. Verify returns 200 even for an invalid or revoked credential; validate the `valid` field, not just HTTP status.

Issuance authenticates the session token but does not apply the device/IP guard used by the guarded session routes. Online verification checks the signing key, signature and JWT time claims, the issuer and certificate URL, and current session eligibility. It returns the signed `vc`; it does not compare the credential's contents with a freshly generated credential.


## Offline signature verification


The keys are served by the API itself at `GET /.well-known/jwks.json`, not by the documentation site. For the sample server, save them with `curl -fsS "$API/.well-known/jwks.json" > jwks.json` and export `JWT` and `ISSUER=http://localhost:3501` before running the example. The local JWKS contained both an RSA key and an Ed25519 key; the Node signature verification below was executed against the issued token and returned `true`.

Obtain the JWKS over a trusted channel, retain it locally, and select the Ed25519 public key by `kid`. This Node.js example verifies the signature and checks issuer and not-before. It does not check server-side eligibility or revocation; call the verify endpoint for that.

```js
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const jwt = process.env.JWT;
const issuer = process.env.ISSUER;
const jwks = JSON.parse(readFileSync('jwks.json', 'utf8'));
const [header64, payload64, signature64] = jwt.split('.');
const header = JSON.parse(Buffer.from(header64, 'base64url'));
const payload = JSON.parse(Buffer.from(payload64, 'base64url'));
const jwk = jwks.keys.find(k => k.kid === header.kid && k.kty === 'OKP' && k.crv === 'Ed25519');
if (header.alg !== 'EdDSA' || !jwk ||
    !verify(null, Buffer.from(`${header64}.${payload64}`), createPublicKey({key: jwk, format: 'jwk'}), Buffer.from(signature64, 'base64url')) ||
    payload.iss !== issuer || (payload.nbf != null && payload.nbf > Date.now() / 1000)) {
  throw new Error('Invalid credential');
}
console.log(payload.vc);
```

Signature verification alone cannot establish that the credential is still eligible. The online endpoint checks the current session after verifying the signature. Keep retired public keys available for as long as old credentials must verify; removing a key makes those signatures unverifiable by the server and by verifiers without a retained copy. If `CERT_IDENTITY_SALT` is unset, rotating the signing key also changes subsequently generated identity hashes. See [key rotation](/operations/rotation).

## Verification lifecycle

```mermaid
sequenceDiagram
  participant R as Respondent
  participant A as API
  participant V as Verifier
  R->>A: Complete a passing session
  R->>A: Request certificate with session token
  A-->>R: JWT and credential
  R->>V: Share JWT
  V->>A: POST JWT to verify
  A-->>V: Validity and credential
```

In the local single-question example in [sessions](/delivery/sessions#worked-single-question-attempt), issuing the passing session's certificate returned 200. Posting that JWT to the verification endpoint returned 200 with `valid: true` and its credential. Posting `{"jwt":"invalid"}` returned:

```json
{"valid":false,"reason":"invalid"}
```

### Common mistakes

Do not treat the public credential page as proof that an independently supplied JWT is valid. Verify the JWT itself, and use online verification when current eligibility matters. Offline signature verification cannot detect a later deletion or loss of eligibility.
