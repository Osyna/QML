# @qml/core

The QML engine without a server: question types, grading, branching flows, sessions and
format conversion (GIFT, CSV, QTI 2.1). Use it for offline practice, previews, or to run QML
inside your own backend.

```ts
import { QmlEngine, prepareDocument, createSession, currentQuestion, answer } from '@qml/core';

const engine = new QmlEngine();
const { program, question } = prepareDocument(doc, /* seed */ 42);
const state = createSession(program);
const outcome = await answer(engine, state, question(currentQuestion(state)), 'Paris');
console.log(outcome.result.outcome, state.totalScore);
```

Built from `src/core` of the QML API with `npm run build:core` (output: `dist-core/`).
