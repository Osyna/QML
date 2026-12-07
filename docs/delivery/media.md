# Media and uploads

The API supports session-owned uploads for File-Upload and Media-Response answers, and staff-owned uploads without a session. Uploads use a signed PUT URL; complete the upload before submitting the resulting media URL in an answer.

## Upload flow

`POST /media/uploads` accepts a session token when `sessionId` is supplied, or a staff API key. Body fields:

| Field | Rules |
| --- | --- |
| `sessionId` | Optional positive integer; required for non-staff. |
| `questionId` | Optional positive integer; if supplied, the question's `accept` restriction is checked. |
| `fileName` | Required string, at most 255 characters. |
| `mimeType` | Required string, at most 255 characters; a type/subtype without parameters. |
| `size` | Required positive integer bytes, at most `MEDIA_MAX_BYTES`. |

A successful 201 response contains `{id, uploadUrl, method:"PUT", headers, url}`. PUT the exact bytes with the returned headers. For local storage, `PUT /media/local/:id` uses the signed `expires` and `signature` query parameters and returns 204. For S3, the URL is a direct presigned PUT to the bucket. Then call `POST /media/:id/complete` with the session token or staff key; it returns 204.

```sh
# Example file is exactly five bytes.
printf hello > sample.txt
curl -X POST "$API/media/uploads" -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' \
  -d "{\"sessionId\":$ID,\"fileName\":\"sample.txt\",\"mimeType\":\"text/plain\",\"size\":5}"
# Set UPLOAD_URL and MEDIA_ID from the response.
curl -X PUT "$UPLOAD_URL" -H 'content-type: text/plain' --data-binary @sample.txt
curl -X POST "$API/media/$MEDIA_ID/complete" -H "x-session-token: $TOKEN"
```

Use the returned `url` in an answer. The player sends File-Upload as `{url,name,size,type}` and Media-Response as `{url,mimeType,transcript?}`. The server checks its own media URLs recursively in answer values and requires an uploaded object belonging to that session; failures produce `INVALID_RESPONSE`.

The player includes `questionId` in its upload request, so the question's `accept` restriction is enforced. Custom integrations must send `questionId` too; without it, only the global size and MIME rules apply. The ownership check recognizes only URLs beginning with the server's configured `PUBLIC_URL` followed by `/media/`; it does not establish ownership of arbitrary external URLs.

`GET /media/:id` requires the owning session token in `x-session-token` or `token` query parameter, or staff access. It streams the object with its content type, length and `X-Content-Type-Options: nosniff`. A query token can leak through logs and browser history; prefer the header.

## Limits and integrity

`MEDIA_MAX_BYTES` defaults to 50 MiB. The API rejects the configured set of executable, script, HTML and SVG MIME types and dangerous filename extensions with 415; this is a denylist, not file-content inspection. A supplied question `accept` supports exact MIME types, MIME wildcards and filename extensions. Oversized files return 413. Local uploads enforce exact declared byte count and the normalized lowercase content type returned in the upload descriptor. Local signed upload URLs last 15 minutes; S3 PUT URLs last five minutes.

S3 completion checks object size, content type and presence of ETag, then stores the ETag. Reads recheck the ETag and use `If-Match`; changed objects are marked tampered and return 409. This is change detection, not a guarantee that ETag is a cryptographic content hash. Local storage does not perform this ETag check.

## Storage and deletion

`MEDIA_DRIVER=s3` selects S3; otherwise local storage uses `MEDIA_DIR` (default `./media`). Set `S3_BUCKET`, optionally `S3_REGION` (default `us-east-1`), `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE=true`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Without both explicit credentials the AWS SDK credential chain is used. Configure CORS on S3-compatible providers for browser PUTs. `PUBLIC_URL` controls API URLs. `MEDIA_SIGNING_SECRET` signs local URLs; otherwise `API_KEY`, then a random process secret is used. A random secret invalidates pending signed URLs on restart.

User/session erasure marks associated objects as deleting and removes their association before asynchronous physical cleanup. The hourly cleanup also removes pending objects older than 24 hours; deleting tombstones are eligible after one minute. Cleanup failures are logged and retried. See [privacy](/platform/privacy) and [configuration](/operations/configuration).

## Observed local upload

For a five-byte `text/plain` upload in a session, a local instance returned 201 with an object containing `id`, `uploadUrl`, `method`, `headers`, and `url`. The signed URL is short-lived and must be taken from your own response. The subsequent PUT returned 204, completion returned 204, and an authenticated GET returned 200 with the exact bytes `hello`.

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant S as Storage
  C->>A: Create upload with session token
  A-->>C: Signed PUT URL and media URL
  C->>S: PUT bytes with returned headers
  C->>A: Complete upload
  C->>A: Submit answer containing media URL
```

### Common mistakes

Do not submit an upload URL as the answer: use the returned media `url`. Preserve the exact content type and size from creation. A direct S3 PUT must be followed by completion before an answer can use the object.

## Worked File-Upload answer

Continue after creating the single-question example in [sessions](/delivery/sessions#worked-single-question-attempt), so the new question and questionnaire IDs are both 2. Create and publish a File-Upload question and start an anonymous session:

```sh
API=http://localhost:3501
curl "$API/questions" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"type":"File-Upload","content":{"text":"Upload"}}'
curl "$API/questionnaires" -X POST -H 'x-api-key: root-key' -H 'content-type: application/json' \
  -d '{"name":"Upload example","type":"PathBased","pool":[{"type":"question","question":2}]}'
curl "$API/questionnaires/2/publish" -X POST -H 'x-api-key: root-key'
curl "$API/sessions" -X POST -H 'content-type: application/json' -d '{"questionnaireId":2}'
```

In the observed run, these produced question ID 2, questionnaire ID 2 and session ID 3; use the actual IDs and session token returned by your server. Create the upload with `ID=3` and `TOKEN` set to that session's token:

```sh
printf hello > sample.txt
curl "$API/media/uploads" -X POST -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' \
  -d "{\"sessionId\":$ID,\"questionId\":2,\"fileName\":\"sample.txt\",\"mimeType\":\"text/plain\",\"size\":5}"
```

Observed 201; the signature and expiry are historical and cannot be reused:

```json
{"id":1,"uploadUrl":"http://localhost:3501/media/local/1?expires=1796642429&signature=44023f2e1aca319f2a5711732d0eccdd8d546dfe6735ee5ad8b9a7be38369dd3","method":"PUT","headers":{"content-type":"text/plain"},"url":"http://localhost:3501/media/1"}
```

Set `UPLOAD_URL`, `OBJECT_ID`, and `OBJECT_URL` from your response, not the expired example:

```sh
curl -i -X PUT "$UPLOAD_URL" -H 'content-type: text/plain' --data-binary @sample.txt
curl -i -X POST "$API/media/$OBJECT_ID/complete" -H "x-session-token: $TOKEN"
curl -i "$API/media/$OBJECT_ID" -H "x-session-token: $TOKEN"
curl "$API/sessions/$ID/answer" -X POST -H "x-session-token: $TOKEN" \
  -H 'content-type: application/json' \
  -d "{\"userAnswer\":{\"url\":\"$OBJECT_URL\",\"name\":\"sample.txt\",\"size\":5,\"type\":\"text/plain\"},\"step\":0,\"attempt\":0}"
```

The local PUT and completion returned 204 with empty bodies; GET returned 200 with body `hello`. The answer returned 200:

```json
{"result":{"outcome":"recorded","isCorrect":false,"score":0,"maxScore":0,"percentage":0,"feedback":"Sent","hintCost":0,"usedHints":[]},"retry":false,"session":{"id":3,"questionnaireId":2,"version":1,"userId":null,"metadata":null,"status":"completed","step":1,"progress":{"answered":1,"total":1},"score":{"total":0,"max":0},"attempt":0,"startedAt":"2026-12-07T11:05:29.000Z","completedAt":"2026-12-07T11:05:29.101Z"}}
```

This recorded response is not a correct/incorrect auto-grade. A Media-Response uses `{url,mimeType,transcript?}` rather than the File-Upload shape.

## Route access and errors

| Route | Authorization and inputs | Success |
| --- | --- | --- |
| `POST /media/uploads` | Session token with `sessionId`, or staff key; JSON fields are listed above. | 201 JSON upload descriptor. |
| `PUT /media/local/:id` | Signed `expires` and `signature` query; exact `content-type` and raw bytes. | 204, no body. |
| `POST /media/:id/complete` | Owning session token or staff key; integer ID, no body. | 204, no body. |
| `GET /media/:id` | Owning session token or staff key; integer ID, no body. | 200 streamed bytes. |

| Status | Cause |
| --- | --- |
| 400 | DTO validation failure or local byte count shorter than declared. |
| 403 | Missing or invalid owner token, or invalid/expired local signature. |
| 404 | Unknown, deleted, inaccessible, or not-yet-uploaded media. |
| 409 | Stored S3 ETag no longer matches. |
| 413 | Declared or uploaded bytes exceed the limit, or S3 size differs from the declaration. |
| 415 | Disallowed type or extension, question restriction mismatch, or wrong uploaded content type. |

Local upload signatures cover the object ID, private object key and expiry using HMAC-SHA256. Treat the signed URL as a bearer credential. A successful local PUT changes the object from pending to uploaded, so the signed PUT cannot be reused even before the completion call.

## Configuration

| Variable | Meaning and default |
| --- | --- |
| `MEDIA_DRIVER` | Exactly `s3` selects S3; otherwise local. |
| `MEDIA_DIR` | Local directory; `./media`. |
| `MEDIA_MAX_BYTES` | Maximum upload size; 52,428,800 bytes. |
| `MEDIA_SIGNING_SECRET` | Local URL HMAC secret; falls back to `API_KEY`, then a random process secret. |
| `PUBLIC_URL` | Base for media URLs; defaults to `http://localhost:<PORT>`. |
| `S3_BUCKET` | Required for S3. |
| `S3_REGION` | AWS region; `us-east-1`. |
| `S3_ENDPOINT` | Optional S3-compatible endpoint. |
| `S3_FORCE_PATH_STYLE` | Set exactly `true` for path-style bucket addressing where required. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Used together; otherwise the AWS SDK credential chain is used. |

For browser uploads to S3, configure the bucket's CORS policy to allow the application's origin, PUT, and the `content-type` request header. The API streams downloads rather than handing the browser the bucket URL. Pending uploads older than 24 hours and deletion tombstones older than one minute are eligible for cleanup in batches of up to 100.
