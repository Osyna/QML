# Core SDK

`@qml/core` runs the QML engine in process without the HTTP server. Use it for offline practice, previews, grading and format conversion. It does not persist sessions or enforce server authorization. The package declares `fast-xml-parser` as a dependency for formats.

```sh
npm install @qml/core
```

The repository builds the package with `npm run build:core` into `dist-core/`. The package metadata currently declares version `1.0.0`; document format version `QML_VERSION` is separately `"1.0"`. Pin package versions independently of document versions.

## Run a session in memory

This complete example also converts formats and schedules a practice review. Run it with TypeScript and `@qml/core` installed. It was executed against `src/core` using `ts-node`.

```ts
import {
  QmlEngine, validateDocument, prepareDocument, createSession, currentQuestion,
  answer, review, ratingFromResult, toCsv, fromCsv, toGift, fromGift,
  toQtiPackage, fromQti, registerMessages, message,
  type QmlDocument, type PracticeState,
} from '@qml/core';

async function main() {
  const doc: QmlDocument = {
    qml: '1.0',
    questionnaire: {
      name: 'Capital', type: 'Questionnaire',
      pool: [{ type: 'question', question: 'capital' }],
    },
    questions: [{
      key: 'capital', type: 'MCQ',
      content: { text: 'Capital of France?', answers: [
        { answerText: 'Paris', isCorrect: true },
        { answerText: 'Lyon', isCorrect: false },
      ] },
    }],
  };
  const engine = new QmlEngine();
  console.log('issues', JSON.stringify(validateDocument(engine, doc)));
  const { program, question } = prepareDocument(doc, 42);
  const state = createSession(program, { now: new Date('2026-01-01T00:00:00Z') });
  const ref = currentQuestion(state);
  if (ref === undefined) throw new Error('No current question');
  const result = await answer(engine, state, question(ref), 'Paris', {
    now: new Date('2026-01-01T00:00:01Z'),
  });
  console.log('session', result.result.outcome, state.totalScore, state.status);
  const card: PracticeState = {
    due: new Date('2026-01-01T00:00:00Z'), interval: 0, ease: 2.5,
    reps: 0, lapses: 0, lastReview: null,
  };
  const updated = review(card, ratingFromResult(result.result, 3), new Date('2026-01-01T00:00:00Z'));
  console.log('practice', updated.due.toISOString(), updated.interval, updated.ease);
  console.log('formats', fromCsv(toCsv(doc)).questions.length,
    fromGift(toGift(doc).text).questions.length,
    fromQti(toQtiPackage(doc).files).questions.length);
  registerMessages('xx', { 'outcome.correct': 'Right' });
  console.log('message', message('outcome.correct', 'xx'));
}
main().catch(console.error);
```

```text
issues []
session correct 1 completed
practice 2026-01-02T00:00:00.000Z 1 2.65
formats 1 1 1
message Right
```

The flow must reference questions in `questionnaire.pool`: an empty flow immediately completes. `validateDocument` returns issues; it does not throw on ordinary validation issues. `prepareDocument` compiles the flow and can throw for invalid flows. Check issues before starting. `answer` mutates the state. Store that state yourself if it must survive a process restart. Local code contains answers and cannot hide them from a user controlling the client.

### Session options

| Option | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `now` | `Date` | Current time | Sets session start time. |
| `timeLimit` | `number` | Absent | Session duration in seconds when truthy. |
| `timeFactor` | `number` | `1` for the limit calculation | Multiplies the session duration. |
| `metadata` | `Record<string, unknown>` | Absent | Caller-supplied metadata retained in state. |
| `context` | `Record<string, unknown>` | Absent | Caller-supplied context for the session. |
| `locale` | `string` | Absent | Locale for result messages. |

```mermaid
stateDiagram-v2
  [*] --> active: flow has a question
  [*] --> completed: empty flow
  active --> completed: flow ends
  active --> expired: time limit passes
```

### Answer options

| Option | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `now` | `Date` | Current time | Time used for session processing. |
| `step`, `attempt` | `number` | Absent | Check the caller's expected step and attempt. |
| `usedHints` | `number[]` | Absent | Hint indices for offline or batch answers. |
| `timeSpent` | `number` | Elapsed time since the question was presented | Caller-measured elapsed seconds. Supplying it bypasses the per-question elapsed-time timeout check. |
| `noRetry` | `boolean` | `false` | Disables auto-hint retry. |
| `locale` | `string` | Session locale | Locale for the grade result. |

### Common mistakes

- Passing the document's question list without a corresponding flow produces a completed session with no current question.
- Treating `prepareDocument` as validation can miss question-definition issues. Call `validateDocument` first.
- Shipping answer keys in an offline document exposes them to the person running the client. Use server-side delivery when answer secrecy matters.

## Grading and extension

`engine.grade(question, raw, options?)` parses and grades a single response without a session and returns `Promise<Graded>` with normalized `response` and `result`. `engine.present` creates a respondent view; it excludes checks and correct answers, but a locally shipped document itself remains inspectable. `engine.register(handler)` installs or replaces a handler by its `type`. `EngineOptions` accepts `handlers`, `evaluator`, `codeRunner`, and `transcriber`.

`AnswerEvaluator.evaluate` receives `{ question, answer, reference?, checkType, prompt?, sensitivity?, rubric? }` and returns `Promise<{ ratio: number; feedback?: string; criteria?: Record<string, number> }>`. `CodeRunner.run` receives `{ language, source, tests: { input, output, hidden?, points? }[] }` and returns `Promise<{ results: { passed: boolean; output?: string; error?: string }[] }>`. The transcriber is a structural interface, not a separately exported `Transcriber` type: `{ transcribe(input: { url: string; mimeType?: string }): Promise<string> }`. Supply appropriately isolated implementations: the core interface does not itself sandbox submitted code or fetch media.

`review(card, rating, now)` returns a new SM-2-style `PracticeState`; `interval` is in days. An `again` rating resets the interval to zero and increases lapses. `ratingFromResult(result, timeSpent?)` uses seconds for the optional time. The caller stores the returned card.

`toGift` and `toQtiPackage` return a `skipped` list; inspect it before treating an export as complete. `fromQti` accepts a file-name-to-XML map, not ZIP bytes. `zip(files)` creates ZIP bytes from that map. CSV, GIFT and QTI are format conversions rather than guaranteed lossless serializations of every QML feature. See [formats](/authoring/import-export).

### Hint, expression and conversion walkthrough

This second run uses the same document structure as above and adds a hint. In a repository checkout, use `npx ts-node --transpile-only` with the import changed to `./src/core`. The output below was observed with fixed timestamps and seed.

```ts
import {
  QmlEngine, validateDocument, prepareDocument, createSession, currentQuestion,
  revealHint, answer, evaluate, pipe, registerMessages, message,
  review, ratingFromResult, toCsv, fromCsv, toGift, fromGift,
  toQtiPackage, fromQti, zip, createRng, variantSeed,
  type QmlDocument, type PracticeState,
} from '@qml/core';

async function main() {
  const doc: QmlDocument = {
    qml: '1.0',
    questionnaire: { name: 'Capital', type: 'Questionnaire',
      pool: [{ type: 'question', question: 'capital' }] },
    questions: [{ key: 'capital', type: 'MCQ', content: {
      text: 'Capital of France?',
      answers: [{ answerText: 'Paris', isCorrect: true }, { answerText: 'Lyon', isCorrect: false }],
      hints: [{ hintText: 'City of light', cost: 0 }],
    } }],
  };
  const engine = new QmlEngine();
  console.log('issues', JSON.stringify(validateDocument(engine, doc)));
  const { program, question } = prepareDocument(doc, 42);
  const state = createSession(program, { now: new Date('2026-01-01T00:00:00Z') });
  const q = question(currentQuestion(state)!);
  console.log('hint', JSON.stringify(revealHint(engine, state, q)));
  const done = await answer(engine, state, q, 'Paris', { now: new Date('2026-01-01T00:00:01Z') });
  console.log('grade', JSON.stringify(done.result));
  console.log('session', state.status, state.totalScore);
  console.log('expression', evaluate('score + 2', { score: 3 }));
  console.log('pipe', pipe({ type: 'Free-Text', content: { text: 'Hello {{name}}' } }, { name: 'Ada' }).content.text);
  registerMessages('xx', { 'outcome.correct': 'Right' });
  console.log('message', message('outcome.correct', 'xx'));
  const card: PracticeState = { due: new Date('2026-01-01T00:00:00Z'),
    interval: 0, ease: 2.5, reps: 0, lapses: 0, lastReview: null };
  const next = review(card, ratingFromResult(done.result, 3), new Date('2026-01-01T00:00:00Z'));
  console.log('practice', next.due.toISOString(), next.interval, next.ease);
  const gift = toGift(doc), qti = toQtiPackage(doc);
  console.log('formats', fromCsv(toCsv(doc)).questions.length, fromGift(gift.text).questions.length,
    fromQti(qti.files).questions.length, 'zip', zip(qti.files).length,
    'skipped', gift.skipped.length, qti.skipped.length);
  const rng = createRng(42);
  console.log('random', rng(), variantSeed(42, 'capital'));
}
main().catch(console.error);
```

```text
issues []
hint {"index":0,"text":"City of light","cost":0}
grade {"outcome":"correct","isCorrect":true,"score":1,"maxScore":1,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[0]}
session completed 1
expression 5
pipe Hello Ada
message Right
practice 2026-01-02T00:00:00.000Z 1 2.65
formats 1 1 1 zip 2239 skipped 0 0
random 0.6011037519201636 773439219
```

### Adaptive IRT

IRT calculations are used internally by adaptive session flows, but `probability`, `information`, `estimate`, `parameters` and `IrtParameters` from `src/core/irt.ts` are **not** exported by the core package entry point. Do not import them from `@qml/core`. The internal estimator uses a normal prior on an 81-point theta grid from -4 to 4, with likelihoods clamped away from zero and one; adaptive behavior is described in [flows](/authoring/flows).

### Runtime compatibility

The engine is framework-independent and supports in-memory browser and Node usage when bundled with its dependencies. QTI parsing uses `fast-xml-parser`; ZIP output is a `Uint8Array`, not a Node `Buffer`. Network access, persistence, secure code execution and credential enforcement belong to the embedding application.

## Seeds and time

`prepareDocument(doc, seed)` uses seed `0` by default for flow expansion. `createRng(seed)` supplies a repeatable pseudorandom sequence; `variantSeed(sessionSeed, questionId)` derives a question seed and `instantiate(question, seed)` draws a variant. `engine.present` also accepts `seed`, default `0`. The same inputs, seed, implementation and call order reproduce the same random choices; session timing and external evaluator, runner and transcriber results are separate inputs. Supply `now` when creating or answering a session for reproducible time-dependent behavior. `randomSeed()` is intended for generating a fresh seed.

## Public API

All names below are exported by `src/core/index.ts`. Types are compile-time exports. For exact field definitions, use the shipped `.d.ts` files and the [document model](/authoring/qml-document).

### Engine and document

| Export and signature | Purpose |
| --- | --- |
| `new QmlEngine(options?: EngineOptions)` | Engine with built-in and optional handlers. |
| `engine.register(handler: QuestionTypeHandler): this`; `engine.handler(type: string): QuestionTypeHandler`; `engine.catalog()` | Register, retrieve, or list handlers. Unknown handler throws `QmlError`. |
| `engine.validateQuestion(q: QuestionDefinition): Issue[]`; `engine.assertValidQuestion(q): void` | Validate a definition; the latter throws on issues. |
| `engine.maxScore(q): number`; `engine.grade(q, raw, options?): Promise<Graded>` | Compute maximum score and grade. Grade options are `{ usedHints?: number[]; locale?: string }`. |
| `engine.review(q, previous, input, options?): GradeResult` | Apply a manual score or rubric criteria. `input` accepts `score`, `criteria`, `feedback`, `locale`; options accepts `locale`. |
| `engine.result(outcome, score, maxScore, feedback?, extra?, locale?): GradeResult` | Construct a synthetic result. |
| `engine.hint(q, index): HintReveal`; `engine.present(q, options?): PublicQuestion`; `engine.solution(q): unknown` | Reveal a hint, render a public view, or obtain the expected solution. Presentation options are `{ seed?: number; revealedHints?: number[] }`. |
| `validateDocument(engine: QmlEngine, doc: QmlDocument): Issue[]` | Validate document and flow references. |
| `prepareDocument(doc: QmlDocument, seed?: number): { program: Program; question: (ref: QuestionRef) => QuestionDefinition }` | Expand and compile a document for execution. |
| `remapFlow(nodes: PathNode[], question: (ref: QuestionRef) => QuestionRef, pool?: (ref: number) => number): PathNode[]` | Rewrite references. |
| `flowQuestionRefs(nodes: PathNode[], out?: Set<string>): Set<string>` | Collect direct question references, excluding pools. |
| `QML_VERSION: "1.0"` | Document format version constant. |

### Flow and session

| Export and signature | Purpose |
| --- | --- |
| `poolIds(nodes: PathNode[]): number[]`; `questionRefs(program: Program): QuestionRef[]` | Collect pool IDs or program question references. |
| `expandFlow(nodes: PathNode[], options: ExpandOptions): PathNode[]` | Expand pools and groups. |
| `checkFlow(nodes: PathNode[]): { program: Program; issues: Issue[] }`; `compileFlow(nodes: PathNode[]): Program` | Check or compile flow; compile throws on issues. |
| `settle(program: Program, pc: number, detectLoop?: boolean, runtime?: FlowRuntime): number`; `start(program: Program, runtime?: FlowRuntime): number`; `advance(program: Program, pc: number, key?: string, runtime?: FlowRuntime): number` | Navigate instructions. `DONE` is `-1`. |
| `matchBranch(keys: string[], response: unknown, result: GradeResult): string \| undefined` | Select a branch by answer, numeric condition, outcome or default. |
| `createSession(program: Program, options?: { now?: Date; timeLimit?: number; timeFactor?: number; metadata?: Record<string, unknown>; context?: Record<string, unknown>; locale?: string }): SessionState` | Start a mutable in-memory session. Limits are seconds. |
| `currentQuestion(state: SessionState): QuestionRef \| undefined`; `sessionScope(state: SessionState): Record<string, unknown>` | Get current reference or expression scope. |
| `answer(engine, state, question, raw, options?: AnswerOptions): Promise<StepOutcome>`; `skip(engine, state, question, now?: Date): StepOutcome` | Grade or skip the current step. |
| `revealHint(engine, state, question): HintReveal`; `expire(state, now?: Date): boolean` | Reveal next hint or expire a timed-out session. |
| `submitAll(engine, state, getQuestion, submissions: Submission[], now?: Date): Promise<StepRecord[]>` | Replay a batch along its evaluated flow. |
| `rescore(state, stepIndex: number, result: GradeResult): void`; `passed(state, criteria: PassCriteria): boolean \| undefined` | Replace a grade and recalculate totals; evaluate pass criteria. |
| `MAX_STEPS: 1000` | Cap on recorded session steps. |

Batch replay skips questions missing from the submissions and ignores submissions outside the evaluated flow. An omitted batch `timeSpent` is treated as zero, so per-question elapsed-time checks are bypassed for batch answers.

In the table, `engine`, `state`, `question` and `getQuestion` mean `QmlEngine`, `SessionState`, `QuestionDefinition` and `(ref: QuestionRef) => QuestionDefinition`, respectively.

### Expressions, variants, messages and formats

| Export and signature | Purpose |
| --- | --- |
| `compileExpression(source: string, options?: { math?: boolean }): (scope: Record<string, unknown>) => unknown`; `evaluate(source: string, scope: Record<string, unknown>): unknown` | Compile or evaluate an expression. |
| `localize(q: QuestionDefinition, locale?: string): QuestionDefinition`; `pipe(q: QuestionDefinition, scope: Record<string, unknown>): QuestionDefinition`; `instantiate(q: QuestionDefinition, seed: number): QuestionDefinition` | Apply translations, interpolate expressions or draw a variant. |
| `variantSeed(sessionSeed: number, questionId: QuestionRef): number`; `createRng(seed: number): () => number`; `randomSeed(): number` | Seed derivation and random numbers. |
| `registerMessages(locale: string, record: Record<string, string>): void`; `message(key: string, locale?: string, params?: Record<string, unknown>): string` | Register messages and resolve/interpolate a message. |
| `review(card: PracticeState, rating: PracticeRating, now: Date): PracticeState`; `ratingFromResult(result: GradeResult, timeSpent?: number): PracticeRating` | Schedule practice and derive a rating. |
| `toCsv(doc: QmlDocument): string`; `fromCsv(text: string): QmlDocument` | Convert CSV. |
| `toGift(doc: QmlDocument): { text: string; skipped: SkippedQuestion[] }`; `fromGift(text: string, options?: { name?: string }): QmlDocument` | Convert GIFT. |
| `toQtiPackage(doc: QmlDocument): { files: Record<string, string>; skipped: SkippedQuestion[] }`; `fromQti(files: Record<string, string>): QmlDocument` | Convert QTI files. |
| `zip(files: Record<string, string \| Uint8Array>): Uint8Array` | Package files as ZIP bytes. |

### Handler helpers and errors

| Export and signature | Purpose |
| --- | --- |
| `builtinHandlers: QuestionTypeHandler<any>[]` | Built-in handlers used by new engines. |
| `issue(path: string, message: string): Issue`; `invalidResponse(message: string): QmlError` | Construct a validation issue or invalid-response error. |
| `optionId(c: Choice): string`; `findChoice(choices: Choice[], value: string): Choice \| undefined`; `textMatches(accepted: string[], value: string, caseSensitive?: boolean): boolean` | Match choices and text. |
| `requireString(raw: unknown, what?: string): string`; `requireNumber(raw: unknown): number` | Normalize input or throw an invalid-response error. |
| `new QmlError(code: QmlErrorCode, message: string, issues?: Issue[])` | Error with `code` and `issues`; see [errors](/reference/errors). |

### Public types and enums

| Export | Meaning / example |
| --- | --- |
| `QuestionType`, `CheckMethod`, `AICheckType`, `Difficulty`, `QuestionnaireType`, `PathNodeType` | Runtime enums for document values, for example `QuestionType.MCQ` and `PathNodeType.Question`. |
| `Choice`, `Hint`, `Feedback`, `Range`, `Pair`, `Region`, `QuestionContent`, `CheckConfig`, `QuestionDefinition`, `PathNode` | Question and flow structure types; e.g. `const q: QuestionDefinition = { type: 'Free-Text', content: { text: 'Why?' } }`. |
| `QuestionRef = number \| string`; `Outcome` | Question key and grading outcome. |
| `HintReveal`, `GradeResult`, `ValidationResult = GradeResult`, `Issue`, `QmlErrorCode` | Hint, grade, issue and error code shapes. |
| `Graded<R = unknown>`, `PublicQuestion`, `EngineOptions` | Engine result, rendered view and construction options. |
| `Instruction`, `Program`, `ExpandOptions`, `FlowRuntime` | Compiled flow and expansion/runtime types. |
| `SessionStatus`, `StepRecord`, `SessionState`, `StepOutcome`, `AnswerOptions`, `Submission`, `PassCriteria` | Session states, inputs and results. |
| `QmlDocument` | Portable document with `qml`, `questionnaire`, `questions`, optional `pools`. See the working example above. |
| `AnswerEvaluator`, `CodeRunner`, `GradeContext`, `PartialGrade`, `QuestionTypeHandler<R = unknown>` | Extension interfaces; `GradeContext` contains the transcriber contract. |
| `PracticeRating = 'again' \| 'hard' \| 'good' \| 'easy'`, `PracticeState` | Review rating and card scheduling state. |
| `SkippedQuestion` | Information about a question omitted by an export. |
