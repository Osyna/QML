<div v-pre>

# Expressions and piping

Flow conditions and assignments use the core expression parser, not JavaScript evaluation. Piping inserts session values into question content. These mechanisms also run in offline core sessions; the available scope depends on the caller.

## Grammar and precedence

An expression consists of numbers, quoted strings, names and dotted paths, function calls, parentheses, unary and binary operators, and a conditional `condition ? yes : no`. Whitespace is ignored. Numeric literals include `.5`, `1.`, and `1e-3`. Names start with an ASCII letter or underscore; subsequent characters are word characters, and dotted segments can contain digits, so `answers.12` is valid.

Strings use single or double quotes. Backslash escapes `n`, `r` and `t` as newline, carriage return and tab; for any other escaped character the backslash is removed. `true`, `false`, `pi`, and `e` are built-in constants. There are no array or object literals, assignment, bracket access, arbitrary calls, or `null` literal. A missing path evaluates to `undefined`.

| Precedence, low to high | Operators | Associativity and effect |
| --- | --- | --- |
| 1 | `?:` | Conditional; evaluates only the selected branch. |
| 2 | `\|\|` | Short-circuit OR, returns an operand. |
| 3 | `&&` | Short-circuit AND, returns an operand. |
| 4 | `==`, `!=` | Strict equality and inequality. |
| 5 | `<`, `<=`, `>`, `>=` | Comparisons. |
| 6 | `+`, `-` | Addition and subtraction. |
| 7 | `*`, `/`, `%` | Multiplication, division and remainder. |
| 8 | unary `-`, `!`, `^` | Unary operand includes exponentiation; `^` is right-associative. |

All binary operators except `^` associate left to right. Thus `-2^2` evaluates to `-4`, and `2^3^2` to `512`. Arithmetic, comparisons, truthiness and string concatenation follow JavaScript operator semantics, but `==` and `!=` use strict equality. In math mode only, adjacent operands imply multiplication; ordinary flow expressions and templates do not enable math mode.

## Functions

Only the following function names are callable. Arguments are expressions and are evaluated before the function. Numeric functions use JavaScript `Math` behavior, including radians for trigonometry and natural logarithms for `log`. These examples were evaluated by the core evaluator.

| Signature | Example | Result | Constraints and effect |
| --- | --- | --- | --- |
| `abs(x)` | `abs(-2)` | `2` | Absolute value. |
| `min(...values)` | `min(2, 3)` | `2` | Minimum; empty call returns positive infinity. |
| `max(...values)` | `max(2, 3)` | `3` | Maximum; empty call returns negative infinity. |
| `round(x)` | `round(1.6)` | `2` | Nearest integer using `Math.round`. |
| `floor(x)` | `floor(1.6)` | `1` | Round toward negative infinity. |
| `ceil(x)` | `ceil(1.2)` | `2` | Round toward positive infinity. |
| `sqrt(x)` | `sqrt(9)` | `3` | Square root. |
| `sin(x)` | `sin(0)` | `0` | Sine. |
| `cos(x)` | `cos(0)` | `1` | Cosine. |
| `tan(x)` | `tan(0)` | `0` | Tangent. |
| `log(x)` | `log(1)` | `0` | Natural logarithm. |
| `exp(x)` | `exp(0)` | `1` | Exponential. |
| `len(value)` | `len('abc')` | `3` | Returns the value's `length`, or 0 if nullish or absent. |
| `contains(value, item)` | `contains('abc', 'b')` | `true` | String or array `includes`; otherwise false. |

## Scope

`sessionScope(state)` builds the scope for flow execution. Context properties are spread into the top level first; the standard names below overwrite colliding context properties. A `vars` entry takes precedence over a top-level name when resolving an expression, so avoid naming a variable `score` or `answers`. Nested paths read own properties only; the initial top-level lookup also sees inherited properties of the supplied scope.

| Name | Type | Default | Constraints and effect |
| --- | --- | --- | --- |
| `answers` | object | `{}` | Latest normalized response for each question ID; repeated questions overwrite earlier responses. |
| `outcomes` | object | `{}` | Latest grading outcome for each question ID. |
| `vars` | object | `{}` | Variables assigned by flow `set` nodes; their names also resolve directly in expressions. |
| `metadata` | object | `{}` | Session metadata supplied by the caller. |
| `score`, `maxScore` | number | `0` | Accumulated grade and maximum. |
| `percentage` | number | `0` | `score / maxScore * 100`, or 0 if maximum is zero. |
| `last` | object | `{}` | Most recent result's `outcome` and `score`. |
| `steps` | integer | `0` | Number of recorded steps, including skips. |
| `ability` | object | absent | IRT estimate, with `theta` and `se`, when present. |
| `quotas` | object | caller-dependent | Available when supplied in context; quota evaluation can use a narrower scope. |
| `labels` | object | presentation-dependent | Answer display labels supplied by presentation code, not by `sessionScope` itself. |
| Other context keys | any | absent | Spread into the top-level scope; there is no automatic `context` wrapper. |

For example, `answers.12 == 'yes' && score >= 2` can be used as an `if` node's `when`. See [flows](/authoring/flows) for a complete questionnaire.

## Templates and piping

Use `{{path.to.value}}` for an own-property path lookup, or `{{= expression}}` for an expression. Direct lookup starts at the supplied scope, unlike expressions, which also resolve names from `vars`. Arrays render joined with comma and space; null and undefined render as empty text; other values are converted to strings. Core replaces templates in question text, answer text, hint text, feedback, blanks and translations.

The following input and output were obtained with `pipe` using `metadata.name = 'Ada'`, `answers.1 = ['A', 'B']`, and `score = 2`:

```text
Input:  Hello {{metadata.name}}; picks: {{answers.1}}; double: {{= score * 2}}; missing: [{{missing}}]
Output: Hello Ada; picks: A, B; double: 4; missing: []
```

For reproducible generated values, set `content.variables` to arrays of strings or numbers, or ranges `{ "min": 1, "max": 10, "step": 1 }`; `instantiate(question, seed)` draws one value per variable. Ranges include the largest stepped value at or below `max`; `step` defaults to 1 and must be positive, the bounds must be finite and ordered, and arrays must not be empty. `{{name}}` and `{{= name * 2}}` use the generated value. Piping defers unresolved declared variants, and instantiation leaves expressions requiring other scope values for a later pass.

::: warning Rendering and escaping
The core returns text without HTML escaping. Render it as text, or escape it at the HTML boundary. The matcher has no dedicated syntax for escaping a literal template; backslashes do not suppress a matching pair of braces.
:::

## Errors and limits

| Condition | Limit or behavior | Effect |
| --- | --- | --- |
| Expression length | At most 10,000 characters | Longer expressions raise `INVALID_DEFINITION`. |
| Parser recursion | At most 200 levels | Excess depth raises `INVALID_DEFINITION`. |
| Invalid token, unknown function call, missing delimiter | Not supported | Raises `INVALID_DEFINITION`. |
| `__proto__`, `constructor`, `prototype` in an expression path | Forbidden at any path segment | Raises `INVALID_DEFINITION`. |
| Missing property | Allowed | Resolves to undefined; a direct template renders it empty. |
| Evaluation exception | Caught by evaluator | Raises `INVALID_DEFINITION`. |
| Math domain or zero division | JavaScript numeric behavior | Can produce `NaN` or infinity; these are not automatically validation errors. |

Direct template paths use own-property lookup, but are not parsed as expressions. Do not treat either feature as HTML sanitization or a general scripting sandbox.

</div>
