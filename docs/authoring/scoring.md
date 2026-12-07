# Scoring and feedback

Each gradable question has `points` (default 1, nonnegative). Non-gradable questions and questions worth zero produce `recorded` with zero maximum score. A rubric's positive criterion points define the maximum; if `points` is supplied it must equal the rubric total. Choice `score` is a weight from 0 to 1 and overrides `isCorrect` for partial credit. Type-specific handlers determine the raw ratio.

The engine clamps the ratio to [0, 1], compares it to `check.threshold` (default 1 unless the handler specifies another threshold, with a tolerance of `1e-9`), and assigns `correct`, `partial`, `incorrect`, or `pending`. With `partialCredit: false`, the ratio becomes 1 for a correct answer and 0 otherwise. `check.penalty` removes points on an incorrect answer: its score becomes negative penalty. Otherwise score is the ratio times maximum less costs of revealed hints, floored at zero. Hint costs are counted once per distinct valid hint index. Results can also be `recorded`, `timeout` or `skipped`.

`content.feedback.correct`, `.incorrect`, and `.partial` override handler feedback. Partial falls back to incorrect feedback. If no authored or handler feedback is available, the engine uses localized defaults; see [localization](/platform/localization). Choice definitions do not have a per-option feedback field in the core model. `autoHints` offers the next unused hint after an incorrect or partial answer.

## Passing and attempts

Questionnaire `passPercentage` accepts 0–100; `passPoints` is nonnegative. Percentage takes precedence when both are set and requires a positive maximum score, even for a zero threshold. `passText` and `failText` supply outcome text. A pass result is not available while review is pending or when no pass criterion is configured. See [sessions](/delivery/sessions) and [manual review](/grading/manual-review).

`maxAttempts` is a positive integer, `retakeDelay` is a nonnegative number of seconds between starts, and `attemptScoring` is `best` (default), `last`, or `average`. `GET /questionnaires/:id/attempts/:userId` requires reviewer access and returns attempt counts, remaining attempts, next attempt time, aggregate percentage and pass result. Aggregation uses non-active attempts and per-attempt percentage, not raw points.

## Results

`GET /sessions/:id/results` accepts the session token in `x-session-token`; it returns 409 while active. Staff may also access it with an API key. After completion or expiry the response includes `sessionId`, `questionnaireId`, `questionnaireName`, `version`, `userId`, `metadata`, `status`, `totalScore`, `maxScore`, `percentage`, `passed`, `pendingReview`, optional `ability` and `message`, counts, timing, timestamps, and `results`. Each result contains `step`, `questionId`, `questionText`, `userAnswer`, `validationResult`, and, when permitted, `correctAnswer`. Visibility settings can redact results and feedback. A grade result contains `outcome`, `isCorrect`, `score`, `maxScore`, `percentage`, `feedback`, `hintCost`, and optionally `usedHints`, `hint` and `details`. See [session delivery](/delivery/sessions) for request and response examples and token handling.

```sh
curl -H "x-session-token: $SESSION_TOKEN" "$API/sessions/$SESSION_ID/results"
```

A score can change after manual review. A passing decision should therefore wait until pending answers have been resolved.

## Outcomes and arithmetic

| Outcome | Meaning |
| --- | --- |
| `correct` | Ratio reaches threshold. |
| `partial` | Positive ratio below threshold. |
| `incorrect` | Zero ratio, unless pending. |
| `pending` | Grader requires review. |
| `recorded` | Ungraded response. |
| `timeout` | Question time elapsed. |
| `skipped` | Required step omitted during batch submission. |

For a four-point question, a ratio of 0.5 and a one-point hint cost produce `max(0, 4 * 0.5 - 1) = 1`. An incorrect answer with `check.penalty: 2` scores `-2`; the hint deduction is not applied on that penalty branch. These are arithmetic illustrations: the handler determines the ratio.

| Flag | Type | Default | Effect |
| --- | --- | --- | --- |
| `showResult` | boolean | true | When false, respondent results array is empty. |
| `showFeedback` | boolean | true | Controls feedback and solution visibility. |
| `showScore` | boolean | true | Hides score fields in individual respondent grade results, the session view, and the top-level `totalScore`, `maxScore` and `percentage` of respondent results. |
| `showPoints` | boolean | true | Hides points on the respondent question view, not the results totals. |
| `passPercentage` | number | unset | 0–100; takes precedence over `passPoints`. |
| `passPoints` | number | unset | Nonnegative points threshold. |
| `maxAttempts` | integer | unset | At least 1; counts all attempts for an identified user. |
| `retakeDelay` | integer | unset | Nonnegative seconds since the previous start. |
| `attemptScoring` | enum | `best` | `best`, `last`, `average` across non-active attempts. |

For completed attempt percentages 40 and 80, `best` returns 80, `last` returns 80 if that was the second attempt, and `average` returns 60. The attempts endpoint reports `remaining: null` when no cap is configured. Retake limits require an identified user; see [sessions](/delivery/sessions). Unlike an individual session's pass decision, the aggregate `passed` is calculated from the percentage when `passPercentage` is configured even if a non-active attempt still has pending review; do not treat it as final until review is complete.

## Observed results example

This example used a two-point question and a questionnaire with a 50% pass mark. The IDs below were assigned by the isolated database; use the returned IDs in another database.

```sh
API=http://localhost:3302
API_KEY=root-key
curl -sS "$API/questions" -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
  -d '{"type":"MCQ","points":2,"status":"draft","content":{"text":"Which is even?","answers":[{"id":"a","answerText":"2","isCorrect":true},{"id":"b","answerText":"3","isCorrect":false}]}}'
curl -sS "$API/questionnaires" -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
  -d '{"name":"Attempts example","type":"Questionnaire","passPercentage":50,"maxAttempts":3,"attemptScoring":"average","pool":[{"type":"question","question":2}]}'
curl -sS "$API/sessions" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"questionnaireId":1,"userId":"learner","seed":42}'
curl -sS "$API/sessions/1/answer" -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d '{"userAnswer":"a"}'
curl -sS "$API/sessions/1/results" -H "x-api-key: $API_KEY"
```

Observed result in an isolated database, with timestamps and time spent specific to that run:

```json
{"sessionId":1,"questionnaireId":1,"questionnaireName":"Attempts example","version":1,"userId":"learner","metadata":null,"status":"completed","totalScore":2,"maxScore":2,"percentage":100,"passed":true,"pendingReview":0,"message":null,"questionsAnswered":1,"totalQuestions":1,"totalTimeSpent":0.006,"results":[{"step":0,"questionId":2,"questionText":"Which is even?","userAnswer":["a"],"validationResult":{"outcome":"correct","isCorrect":true,"score":2,"maxScore":2,"percentage":100,"feedback":"Correct answer","hintCost":0,"usedHints":[]},"correctAnswer":["a"]}],"startedAt":"2026-12-07T11:04:58.000Z","completedAt":"2026-12-07T11:04:58.716Z"}
```

## Scoring inputs and feedback

| Name | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `points` | number | 1 | Nonnegative; if rubric is present, equals its total | Maximum score for a gradable question. Zero makes it recorded. |
| `content.answers[].score` | number | Derived from `isCorrect` | 0–1 | Choice credit; overrides `isCorrect`. For multiple selections, weighted credits are summed and clamped to 1. Without weights, ratio is `(correct selections - wrong selections) / number of correct choices`, clamped to 0–1. |
| `check.threshold` | number | Handler threshold or 1 | 0–1 | Ratio required for `correct`. It does not scale the score. |
| `check.partialCredit` | boolean | enabled | `false` or enabled | When false, a below-threshold ratio becomes zero and a correct ratio becomes one. |
| `check.penalty` | number | 0 | Used on incorrect outcomes | A nonzero penalty produces a negative score rather than a hint-adjusted score. |
| `content.hints[].cost` | number | 0 | Nonnegative | Each distinct valid revealed index contributes once; normal score is floored at zero after deduction. |
| `autoHints` | boolean | false | Hints must exist | An incorrect or partial answer offers the next unused hint. |

```mermaid
flowchart LR
  A[Parse answer] --> B[Handler ratio]
  B --> C[Clamp and compare threshold]
  C --> D[Apply partial credit rule]
  D --> E[Penalty or hint-adjusted score]
  E --> F[Resolve feedback]
```

Feedback resolution is authored `content.feedback` for the outcome, then handler feedback, then the localized default. For `partial`, authored `partial` falls back to authored `incorrect` before handler feedback. Pending and recorded outcomes follow their own paths; a zero-point recorded answer uses authored `correct` feedback if present.

The following was run through `QmlEngine.grade`. Both choices use explicit weights, the question has four points, and hint index 0 costs one point.

```ts
import { QmlEngine } from './src/core';

const engine = new QmlEngine();
const question = {
  type: 'MCQ', points: 4,
  content: {
    text: 'Pick',
    answers: [
      { id: 'a', answerText: 'A', score: 0.5 },
      { id: 'b', answerText: 'B', score: 0 },
    ],
    hints: [{ hintText: 'Hint', cost: 1 }],
  },
};
await engine.grade(question, 'a', { usedHints: [0, 0] });
await engine.grade({ ...question, check: { threshold: 0.5 } }, 'a');
await engine.grade({ ...question, check: { partialCredit: false } }, 'a');
await engine.grade({ ...question, check: { penalty: 2 } }, 'b', { usedHints: [0] });
```

| Input | Observed outcome | Observed score | Arithmetic |
| --- | --- | --- | --- |
| `a`, hint 0 twice | `partial` | 1/4 | `4 × 0.5 − 1 = 1`; duplicate hint index is counted once. |
| `a`, threshold 0.5 | `correct` | 2/4 | `4 × 0.5 = 2`; reaching threshold does not make the score full. |
| `a`, partial credit disabled | `incorrect` | 0/4 | 0.5 is below the default threshold of 1, so ratio becomes 0. |
| `b`, penalty 2, hint 0 | `incorrect` | -2/4 | The penalty branch returns -2; `hintCost` still reports 1. |

## All questionnaire visibility flags

These are respondent presentation controls, not access control. Staff with full access receive full individual results. With `showScore: false`, respondent results omit `totalScore`, `maxScore` and `percentage`; staff results keep them.

| Name | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `showResult` | boolean | true | Respondent view | False empties the results array; individual answer response becomes `{"outcome":"recorded","feedback":"Sent"}`. |
| `showFeedback` | boolean | true | Respondent view | False removes individual feedback and details and withholds correct answers. |
| `showScore` | boolean | true | Respondent view | False removes score, maxScore, percentage and hintCost from individual grades and hides the session-view score. |
| `showPoints` | boolean | true | Question view | False removes question points. |
| `showDifficulty` | boolean | false | Question view | True retains question difficulty. |
| `showCategory` | boolean | false | Question view | True retains question category. |
| `showTags` | boolean | false | Question view | True retains question tags. |
| `showTimeLimit` | boolean | true | Question view | False removes question time limit. |
| `showTime` | boolean | false | Stored flag | No server result or question presentation effect is implemented. |
| `showPassPercentage` | boolean | false | Stored flag | No server result or question presentation effect is implemented. |
| `showPassPoints` | boolean | false | Stored flag | No server result or question presentation effect is implemented. |

## Three attempts

The following isolated run used a two-point MCQ, `passPercentage: 50`, `maxAttempts: 3`, and `attemptScoring: "average"`. The answers were `a`, `b`, `a`, producing 100%, 0%, 100%. Run this against a fresh questionnaire or an identified user with no previous attempts; do not reuse the already consumed `learner` attempts from the preceding example. Start each session with the same `userId`, answer each before starting the next, then fetch the aggregate:

```sh
API=http://localhost:3302
API_KEY=root-key
for answer in a b a; do
  session=$(curl -sS "$API/sessions" -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
    -d '{"questionnaireId":1,"userId":"learner","seed":42}')
  id=$(printf '%s' "$session" | jq -r .id)
  curl -sS "$API/sessions/$id/answer" -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
    -d "{\"userAnswer\":\"$answer\"}"
done
curl -sS "$API/questionnaires/1/attempts/learner" -H "x-api-key: $API_KEY"
```

`GET /questionnaires/:id/attempts/:userId` requires reviewer or higher. Path `id` is an integer and `userId` is the identified respondent. It returns 200, 400 for an invalid ID, 401/403 for missing or insufficient credentials, and 404 for a missing questionnaire. Observed response:

```json
{"questionnaireId":1,"userId":"learner","scoring":"average","attempts":3,"remaining":0,"nextAttemptAt":null,"percentage":66.67,"passed":true,"sessions":[{"id":1,"status":"completed","totalScore":2,"maxScore":2,"passed":true,"startedAt":"2026-12-07T11:04:58.000Z","completedAt":"2026-12-07T11:04:58.716Z"},{"id":2,"status":"completed","totalScore":0,"maxScore":2,"passed":false,"startedAt":"2026-12-07T11:04:58.000Z","completedAt":"2026-12-07T11:04:58.725Z"},{"id":3,"status":"completed","totalScore":2,"maxScore":2,"passed":true,"startedAt":"2026-12-07T11:04:58.000Z","completedAt":"2026-12-07T11:04:58.734Z"}]}
```

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `attempts`, `remaining` | number, number or null | 0, null | All sessions count toward the cap | Remaining is null when no maximum is configured. |
| `nextAttemptAt` | timestamp or null | null | Previous start plus delay | This may be in the past; it does not by itself guarantee a remaining attempt. |
| `scoring`, `percentage` | string, number or null | `best`, null | Non-active sessions only | `best` chooses maximum, `last` the last by ID, `average` the arithmetic mean. A zero maximum contributes 0%; output rounds to two decimals. |
| `passed` | boolean or null | null | Percentage criterion when configured | Otherwise uses the last non-active session's pass result. |
| `sessions` | array | `[]` | Ordered by ID | Includes active sessions and their scores, status and timestamps. |

## Results response fields

For `GET /sessions/:id/results`, `id` is an integer; use the respondent's `x-session-token` or a staff API key. It returns 200 after completion or expiry, 409 while active, 400 for a malformed ID, 401/403 for authentication or access failure, and 404 for a missing session. The earlier observed response is complete.

| Field | Type | Default | Constraints | Effect |
| --- | --- | --- | --- | --- |
| `sessionId`, `questionnaireId`, `questionnaireName`, `version` | number, number, string, number | — | Snapshot version | Identify the session and questionnaire. |
| `userId`, `metadata` | string or null, object or null | null | Optional at start | Identify the user and supplied metadata. |
| `status` | string | — | `completed` or `expired` here | Session lifecycle state. |
| `totalScore`, `maxScore`, `percentage` | number | 0 | Percentage is zero when maximum is zero; rounded to two decimals | Aggregate score; can be negative. |
| `passed`, `pendingReview`, `message` | boolean or null, number, string or null | null, 0, omitted | Pass withheld while review is pending or criteria absent | Decision, count of pending steps and configured pass/fail text; message can also be null if the configured text is null. |
| `ability` | object | omitted | Adaptive IRT sessions | Estimated `theta` and `se`. |
| `questionsAnswered`, `totalQuestions`, `totalTimeSpent` | number | 0 | Skipped steps excluded from answered count; time is seconds | Counts and summed step time. |
| `results` | array | `[]` | Visibility may redact it | Each step has `step`, `questionId`, `questionText`, `userAnswer`, `validationResult` and, when allowed, `correctAnswer`. |
| `startedAt`, `completedAt` | timestamp or null | — | Completion may be null for expiry | Session timestamps. |

Manual grading replaces the corresponding recorded grade and recomputes session totals and pending-review count. The pass decision and attempt aggregate can therefore change after review; do not treat a pending result as final. See [manual review](/grading/manual-review).
