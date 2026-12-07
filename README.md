# QML

QML is a questionnaire platform for quizzes, exams and surveys. The repository contains a framework-free TypeScript engine, a NestJS API, an embeddable `<qml-player>` web component, a visual studio and a TypeScript client.

The engine validates and grades questions, executes branching flows and converts supported interchange formats. The API stores questionnaires and sessions, supports SQLite and PostgreSQL, and integrates with webhooks, LTI and xAPI.

## Quick start

Use Node.js 22, as in CI:

```sh
npm ci
npm run start:dev
```

The API listens at `http://localhost:3000`; its OpenAPI explorer is at `http://localhost:3000/docs`. Development defaults use a local SQLite database. See the [quick start](https://osyna.github.io/QML/guide/quickstart) for authentication and a first questionnaire.

## Documentation

- [Developer documentation](https://osyna.github.io/QML/)
- [Authoring](https://osyna.github.io/QML/authoring/qml-document) and [question types](https://osyna.github.io/QML/authoring/question-types)
- [Player](https://osyna.github.io/QML/delivery/player), [sessions](https://osyna.github.io/QML/delivery/sessions) and [SDKs](https://osyna.github.io/QML/sdk/core)
- [Deployment](https://osyna.github.io/QML/operations/deployment) and [configuration](https://osyna.github.io/QML/operations/configuration)
- [Contributing](https://osyna.github.io/QML/contributing/development)

The repository also contains [example HTTP requests](examples.http) and the generated [OpenAPI document](openapi.json).
