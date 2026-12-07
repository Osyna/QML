import { QuestionDefinition, QuestionType, Range } from '../model';
import { invalidResponse } from '../errors';
import { issue, QuestionTypeHandler, requireNumber } from './handler';

const DEFAULT_RANGES: Partial<Record<string, Range>> = {
  [QuestionType.Rating]: { min: 1, max: 5, step: 1 },
  [QuestionType.NPS]: { min: 0, max: 10, step: 1 },
  [QuestionType.SemanticDifferential]: { min: 1, max: 7, step: 1 },
  [QuestionType.Slider]: { min: 0, max: 100 },
};

const rangeOf = (q: QuestionDefinition): Range | undefined =>
  q.type === QuestionType.NPS
    ? DEFAULT_RANGES[q.type]
    : (q.content.range ?? DEFAULT_RANGES[q.type]);

const referenceValues = (q: QuestionDefinition): number[] =>
  (q.content.answers ?? []).filter((a) => a.isCorrect !== false).map((a) => Number(a.answerText));

/** Numeric, Slider, Rating, NPS, Semantic-Differential: a number, optionally bounded and stepped. */
export const scaleHandler = (
  type: QuestionType,
  description: string,
): QuestionTypeHandler<number> => ({
  type,
  description,
  response: 'number within content.range (min..max, multiple of step)',
  validate(q) {
    const issues = [];
    const r = rangeOf(q);
    if (r && !(r.min < r.max))
      issues.push(issue('content.range', 'range.min must be lower than range.max'));
    if (r?.step !== undefined && r.step <= 0)
      issues.push(issue('content.range.step', 'step must be positive'));
    referenceValues(q).forEach((v, i) => {
      if (!Number.isFinite(v))
        issues.push(issue(`content.answers[${i}].answerText`, 'reference answer must be a number'));
    });
    return issues;
  },
  parse(q, raw) {
    const n = requireNumber(raw);
    const r = rangeOf(q);
    if (r && (n < r.min || n > r.max))
      throw invalidResponse(`response must be between ${r.min} and ${r.max}`);
    if (r?.step && Math.abs((n - r.min) / r.step - Math.round((n - r.min) / r.step)) > 1e-9)
      throw invalidResponse(`response must be a multiple of ${r.step} from ${r.min}`);
    return n;
  },
  gradable: (q) => referenceValues(q).length > 0,
  grade(q, n) {
    const tolerance = q.check?.tolerance ?? 0;
    const distance = Math.min(...referenceValues(q).map((v) => Math.abs(v - n)));
    return { ratio: distance <= tolerance + 1e-9 ? 1 : 0, details: { distance } };
  },
  present: (q) => ({ range: rangeOf(q) }),
  solution: (q) => referenceValues(q)[0],
});
