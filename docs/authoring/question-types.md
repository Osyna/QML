# Question types

`GET /question-types` is public and returns the registered type names, descriptions and response shapes. The examples below were validated and graded using a default `QmlEngine`, without an AI evaluator, code runner or transcriber. Each example uses the default points and no hints. The example answer is the value of `userAnswer`; the result is the engine grade, not an entire HTTP response. See [QML documents](/authoring/qml-document) for common fields.

## Shared grading and feedback

For gradable questions, points default to 1, or to the rubric total when a rubric is present. Without a rubric, setting `points` to 0 records the response without grading. `check.threshold` defaults to 1, except Free-Text Keywords and AI default to 0.5 and Similarity to 0.8. A ratio at or within 1e-9 below the threshold is `correct`, a positive ratio below it is `partial`, and otherwise it is `incorrect`. A zero threshold can therefore mark a zero ratio correct. `partialCredit: false` makes the score all-or-nothing. Hint costs reduce the score; an incorrect answer can incur `check.penalty`. Feedback uses the outcome-specific `content.feedback`, falling back from partial to incorrect, then to the handler or localized default message. Recorded responses score 0 of 0. Pending responses await grading. See [scoring](/authoring/scoring).

Choice rules: `answers` contains at least two unique option IDs, each with `answerText`, optional `id`, `isCorrect`, `score` (0..1), and `media`. IDs default to answer text. `multiple` permits an array; otherwise exactly one option is accepted. An option can also be selected by matching its answer text; fallback matching ignores case and accents. Choices with neither correctness nor scores are recorded. Single-choice credit is the option score, or 1 for correct and 0 otherwise. For multiple choices with weighted scores, selected scores are summed and clamped to 0..1; otherwise the ratio is (correct selections minus wrong selections) divided by the number of correct options, clamped to 0..1. Duplicate selections are removed. `shuffle` changes presentation order.

Scale rules: a number or numeric string must be in range and on step when present. `range` has `min`, `max`, optional positive `step`, `minLabel` and `maxLabel`; min must be less than max. Numeric reference values are in `answers` and omit those marked `isCorrect: false`. Without a reference the response is recorded. Otherwise the closest absolute distance must be at most `check.tolerance` (default 0, with 1e-9 comparison slack) for full credit.

## Built-in types

### Free-Text

Text response; when eligible references exist and no method is specified, grading defaults to Exact; without either, the response is recorded. `check.method` also supports Keywords, Regex, Similarity, AI and Manual. Text is trimmed, limited to 10,000 characters, and subject to `minChar`/`maxChar`; numbers and booleans are converted to strings. Exact and keywords normalize text unless `caseSensitive`; regex flags default to `i`. Keywords score matched fraction; Similarity uses its similarity ratio. AI can queue review; without an evaluator, its default Meaning check uses local similarity when a reference exists.

<!-- qml:question -->
```json
{
  "type": "Free-Text",
  "content": {
    "text": "Example",
    "answers": [
      {
        "answerText": "Paris"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "paris"
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### MCQ

Single or multiple choice; see choice rules below.

<!-- qml:question -->
```json
{
  "type": "MCQ",
  "content": {
    "text": "Example",
    "answers": [
      {
        "id": "a",
        "answerText": "A",
        "isCorrect": true
      },
      {
        "id": "b",
        "answerText": "B"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "a"
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### Rating

Number in `range`, default 1..5 step 1; see scale rules below.

<!-- qml:question -->
```json
{
  "type": "Rating",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": 4
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Likert

Agreement options; see choice rules below.

<!-- qml:question -->
```json
{
  "type": "Likert",
  "content": {
    "text": "Example",
    "answers": [
      {
        "id": "a",
        "answerText": "Agree"
      },
      {
        "id": "b",
        "answerText": "Disagree"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "a"
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Yes-No

Yes/no choice; if fewer than two answers are supplied, Yes and No options are generated. See choice rules below.

<!-- qml:question -->
```json
{
  "type": "Yes-No",
  "content": {
    "text": "Example",
    "answers": [
      {
        "answerText": "Yes",
        "isCorrect": true
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "Yes"
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### Ranking

Order all item IDs exactly once. `answers` contains at least two items in correct order; score is the fraction of pairwise orderings that agree.

<!-- qml:question -->
```json
{
  "type": "Ranking",
  "content": {
    "text": "Example",
    "answers": [
      {
        "answerText": "A"
      },
      {
        "answerText": "B"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": [
    "A",
    "B"
  ]
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### Matching

Map left items to right targets, either as an object or an array of `{left, right}` pairs. `pairs` are expected mappings; optional `targets` add distractors. Partial mappings are accepted; score is the fraction of pairs matched.

<!-- qml:question -->
```json
{
  "type": "Matching",
  "content": {
    "text": "Example",
    "pairs": [
      {
        "left": "France",
        "right": "Paris"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": {
    "France": "Paris"
  }
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": [],
  "details": [
    true
  ]
}
```

### Fill-in-the-Blank

`blanks` is an array of nonempty arrays of accepted strings. `answers` may instead supply references for one blank. Answer with one string per blank, or a string for one blank. Score is the fraction matching, normalized unless `caseSensitive`.

<!-- qml:question -->
```json
{
  "type": "Fill-in-the-Blank",
  "content": {
    "text": "Example",
    "blanks": [
      [
        "Paris"
      ]
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": [
    "Paris"
  ]
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": [],
  "details": [
    true
  ]
}
```

### Picture-Choice

Choice with optional `media` URLs on options; see choice rules below.

<!-- qml:question -->
```json
{
  "type": "Picture-Choice",
  "content": {
    "text": "Example",
    "answers": [
      {
        "id": "a",
        "answerText": "A",
        "media": "https://example.com/a.png",
        "isCorrect": true
      },
      {
        "id": "b",
        "answerText": "B"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "a"
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### Slider

Number in `range`, default 0..100; see scale rules below.

<!-- qml:question -->
```json
{
  "type": "Slider",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": 50
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Dropdown

Dropdown choice; see choice rules below.

<!-- qml:question -->
```json
{
  "type": "Dropdown",
  "content": {
    "text": "Example",
    "answers": [
      {
        "id": "a",
        "answerText": "A",
        "isCorrect": true
      },
      {
        "id": "b",
        "answerText": "B"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "a"
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### Semantic-Differential

Number in `range`, default 1..7 step 1; labels can describe endpoints. See scale rules below.

<!-- qml:question -->
```json
{
  "type": "Semantic-Differential",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": 4
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Matrix

Map row names to columns, as an object or an array of `{left, right}` pairs. `rows` and `columns` define the grid; rows can be inferred from `pairs` when omitted. Optional `pairs` define expected mappings; with pairs, score is the fraction matched, otherwise responses are recorded. Partial mappings are accepted.

<!-- qml:question -->
```json
{
  "type": "Matrix",
  "content": {
    "text": "Example",
    "rows": [
      "A"
    ],
    "columns": [
      "Yes",
      "No"
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": {
    "A": "Yes"
  }
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Demographic

A string, number or boolean; when `answers` are listed, the response must identify an option. Recorded without grading.

<!-- qml:question -->
```json
{
  "type": "Demographic",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": "France"
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Hotspot

Send a point or 1..50 points. `regions` defines circles, rectangles or polygons; score is correct regions hit minus points outside correct regions, divided by number of correct regions, clamped to 0..1. No correct regions means recorded.

<!-- qml:question -->
```json
{
  "type": "Hotspot",
  "content": {
    "text": "Example",
    "regions": [
      {
        "id": "target",
        "shape": "circle",
        "coords": [
          10,
          10,
          5
        ],
        "isCorrect": true
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": {
    "x": 10,
    "y": 10
  }
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": [],
  "details": {
    "hits": [
      "target"
    ],
    "stray": 0
  }
}
```

### Drag-and-Drop

Map dragged item names to target names. `pairs` defines expected mappings and `targets` adds distractors. Score is the fraction of pairs matched.

<!-- qml:question -->
```json
{
  "type": "Drag-and-Drop",
  "content": {
    "text": "Example",
    "pairs": [
      {
        "left": "A",
        "right": "B"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": {
    "A": "B"
  }
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": [],
  "details": [
    true
  ]
}
```

### Numeric

Number with optional `range` and `check.tolerance`; no default bounds. See scale rules below.

<!-- qml:question -->
```json
{
  "type": "Numeric",
  "content": {
    "text": "Example",
    "answers": [
      {
        "answerText": "42"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": 42
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": [],
  "details": {
    "distance": 0
  }
}
```

### NPS

Number from 0 to 10 in whole steps; this fixed range overrides `content.range`. See scale rules below.

<!-- qml:question -->
```json
{
  "type": "NPS",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": 9
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Date

An ISO-like date string beginning with `YYYY-MM-DD` must also pass JavaScript `Date.parse`; its first ten characters are compared to reference answers except those marked `isCorrect: false`. If any answers are present the response is graded, even if all are marked false; with no answers it is recorded.

<!-- qml:question -->
```json
{
  "type": "Date",
  "content": {
    "text": "Example",
    "answers": [
      {
        "answerText": "2024-07-14"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "2024-07-14"
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### Email

Email string is trimmed, validated and lowercased; recorded without grading.

<!-- qml:question -->
```json
{
  "type": "Email",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": "A@example.com"
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### File-Upload

HTTP(S) URL string or `{url, name?, size?, type?}`; recorded without grading. See [media uploads](/delivery/media).

<!-- qml:question -->
```json
{
  "type": "File-Upload",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": "https://example.com/file.pdf"
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Statement

Informational step. Any answer is ignored; the result is recorded.

<!-- qml:question -->
```json
{
  "type": "Statement",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": null
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```

### Math

Expression string or number, checked for equivalence to eligible reference expressions using deterministic sampled variable values. `check.tolerance` defaults to 1e-6 relative to the larger magnitude or 1; 20 valid samples are required within at most 40 attempts. This is sampled equivalence, not a symbolic proof.

<!-- qml:question -->
```json
{
  "type": "Math",
  "content": {
    "text": "Example",
    "answers": [
      {
        "answerText": "x+x"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "2*x"
}
```

Result:

```json
{
  "outcome": "correct",
  "isCorrect": true,
  "score": 1,
  "maxScore": 1,
  "percentage": 100,
  "feedback": "Correct answer",
  "hintCost": 0,
  "usedHints": []
}
```

### Code

Source string up to 64 KiB; `language` and nonempty `tests` are required. Tests have `input`, `output`, optional `hidden`, and optional positive `points`. Score is weighted passed tests over total; without a runner or if it fails, the result is pending.

<!-- qml:question -->
```json
{
  "type": "Code",
  "content": {
    "text": "Example",
    "language": "python",
    "tests": [
      {
        "input": "1",
        "output": "1"
      }
    ]
  }
}
```

Answer:

```json
{
  "userAnswer": "print(input())"
}
```

Result:

```json
{
  "outcome": "pending",
  "isCorrect": false,
  "score": 0,
  "maxScore": 1,
  "percentage": 0,
  "feedback": "Awaiting review",
  "hintCost": 0,
  "usedHints": []
}
```

### Media-Response

Object with HTTP(S) `url`, optional `mimeType`, `transcript`, and nonnegative `durationSeconds`. `accept` restricts supplied MIME prefixes; `maxDuration` restricts supplied duration. Recorded unless check method is AI or Manual; those can be pending. See [AI grading](/grading/ai-grading).

<!-- qml:question -->
```json
{
  "type": "Media-Response",
  "content": {
    "text": "Example"
  }
}
```

Answer:

```json
{
  "userAnswer": {
    "url": "https://example.com/audio.mp3"
  }
}
```

Result:

```json
{
  "outcome": "recorded",
  "isCorrect": false,
  "score": 0,
  "maxScore": 0,
  "percentage": 0,
  "feedback": "Sent",
  "hintCost": 0,
  "usedHints": []
}
```
