# Quick start

This walkthrough uses a local API at `http://localhost:3101`, a fresh database and the development operator key `root-key`. For installation from a clone, use the [development setup](/contributing/development); for containers, use the [Docker guide](/operations/docker). The example responses below are trimmed from a local run. IDs and tokens differ on your installation.

## Install and start

The npm path needs Node.js and npm. Clone the repository, install its dependencies, and start the API. The following development settings use an in-memory SQL.js database, so all data disappears when the process stops. The command starts TypeScript directly and does not build the player or studio.

```sh
git clone https://github.com/Osyna/QML.git
cd QML
npm ci
DB_TYPE=sqljs DB_SYNCHRONIZE=true DB_MIGRATIONS_RUN=false API_KEY=root-key PORT=3101 LOG_REQUESTS=false node -r ts-node/register/transpile-only src/main.ts
```


### Docker

The repository includes a SQLite Compose configuration. From the repository directory, set a secret and start it with:

```sh
API_KEY=root-key docker compose -f docker-compose.sqlite.yml up --build
```

The supplied Compose file maps port 3000, so use `http://localhost:3000` in the requests below when using that file unchanged. It persists SQLite in a named volume. See [Docker](/operations/docker) for production settings.


::: warning
`root-key` is only an example. Use a secret key and production configuration when deploying. Never embed an authoring key in a browser.
:::

## Create a question

`POST /questions` requires an API key with authoring access.

```sh
curl -sS -X POST http://localhost:3101/questions \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' \
  -d '{"type":"MCQ","content":{"text":"Capital of Italy?","answers":[{"id":"r","answerText":"Rome","isCorrect":true},{"id":"m","answerText":"Milan"}]}}'
```

Selected response fields:

```json
{"id":2,"type":"MCQ","status":"approved"}
```

## Create and publish a questionnaire

Replace `2` with the question ID returned above. `POST /questionnaires` creates the questionnaire; `POST /questionnaires/:id/publish` sets its status to published and creates or reuses a snapshot. New questionnaires default to published; starting a session also snapshots the current content.

```sh
curl -sS -X POST http://localhost:3101/questionnaires \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' \
  -d '{"name":"Italy","type":"Questionnaire","pool":[{"type":"question","question":2}]}'
```

```json
{"id":2,"name":"Italy","type":"Questionnaire","pool":[{"type":"question","question":2}]}
```

```sh
curl -sS -X POST http://localhost:3101/questionnaires/2/publish \
  -H 'x-api-key: root-key' -H 'Content-Type: application/json' -d '{}'
```

The returned `questionnaire.status` was `published`.

## Start, answer and inspect results

`POST /sessions` is public. Copy its token and keep it secret. Substitute your session ID and token in subsequent requests. If `USER_TOKEN_SECRET` is configured, an unauthenticated respondent must send a signed `userToken` instead of `userId`.

```sh
curl -sS -X POST http://localhost:3101/sessions \
  -H 'Content-Type: application/json' \
  -d '{"questionnaireId":2,"userId":"learner"}'
```

```json
{"id":2,"questionnaireId":2,"version":1,"status":"active","step":0,"token":"c86311be-baec-4182-bb30-b46ac0677186"}
```

`POST /sessions/:id/answer` submits the current step. This example uses the token from the local run; yours will differ.

```sh
curl -sS -X POST http://localhost:3101/sessions/2/answer \
  -H 'x-session-token: c86311be-baec-4182-bb30-b46ac0677186' \
  -H 'Content-Type: application/json' \
  -d '{"userAnswer":"r","step":0,"attempt":0}'
```

```json
{"result":{"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"retry":false}
```

```sh
curl -sS http://localhost:3101/sessions/2/results \
  -H 'x-session-token: c86311be-baec-4182-bb30-b46ac0677186'
```

```json
{"sessionId":2,"status":"completed","totalScore":1,"maxScore":1,"percentage":100}
```

## Embed the player

Build the player with `npm run build:player` in another terminal, then load it from the API host and set the questionnaire ID. The component starts its own session; this is separate from the session above.

```html
<script type="module" src="http://localhost:3101/player/qml-player.js"></script>
<qml-player api="http://localhost:3101" questionnaire="2"></qml-player>
```

See [player configuration](/delivery/player) and [session lifecycle](/delivery/sessions) for integration and security details.
