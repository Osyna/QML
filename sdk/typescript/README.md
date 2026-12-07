# @qml/client

Generate the API schema and build the client from the repository root with `npm run openapi && npm run build:sdk`.

```ts
import { createQmlClient } from '@qml/client';

const client = createQmlClient({ baseUrl: 'https://example.com', apiKey: 'key' });
const session = await client.sessions.start({ questionnaireId: 1 });
const view = await client.sessions.get(session.id, session.token);
```

Generate clients for other languages from the same schema:

```sh
openapi-generator-cli generate -i openapi.json -g kotlin -o sdk/kotlin
openapi-generator-cli generate -i openapi.json -g swift5 -o sdk/swift
openapi-generator-cli generate -i openapi.json -g python -o sdk/python
```
