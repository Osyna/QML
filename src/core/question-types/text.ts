import { AICheckType, CheckMethod, QuestionDefinition, QuestionType } from '../model';
import { invalidResponse } from '../errors';
import { clamp01, normalize, similarity } from '../util';
import {
  GradeContext,
  issue,
  PartialGrade,
  QuestionTypeHandler,
  requireString,
  textMatches,
} from './handler';

const MAX_TEXT = 10_000;

const references = (q: QuestionDefinition): string[] =>
  (q.content.answers ?? []).filter((a) => a.isCorrect !== false).map((a) => a.answerText);

/** Free-Text without an explicit check is graded exactly when reference answers exist. */
const methodOf = (q: QuestionDefinition): CheckMethod | undefined =>
  q.check?.method ?? (references(q).length ? CheckMethod.Exact : undefined);

export function parseText(q: QuestionDefinition, raw: unknown): string {
  const text = requireString(raw).trim();
  const max = Math.min(q.maxChar ?? MAX_TEXT, MAX_TEXT);
  if (q.minChar !== undefined && text.length < q.minChar)
    throw invalidResponse(`answer must contain at least ${q.minChar} characters`);
  if (text.length > max) throw invalidResponse(`answer must contain at most ${max} characters`);
  return text;
}

/** Strictness knob over a similarity in [0, 1]: 0 accepts everything, 1 requires identity. */
function applySensitivity(sim: number, sensitivity = 0.5): number {
  if (sensitivity <= 0) return 1;
  if (sensitivity >= 1) return sim === 1 ? 1 : 0;
  return Math.pow(sim, sensitivity);
}

const QUEUED: PartialGrade = { ratio: 0, pending: true, feedback: 'Queued for review' };

async function aiGrade(
  q: QuestionDefinition,
  text: string,
  ctx: GradeContext,
): Promise<PartialGrade> {
  const check = q.check ?? {};
  const checkType = check.checkType ?? AICheckType.Meaning;
  const reference = references(q)[0];
  if (ctx.evaluator) {
    try {
      const r = await ctx.evaluator.evaluate({
        question: q,
        answer: text,
        reference,
        checkType,
        prompt: check.prompt,
        rubric: check.rubric,
        sensitivity: check.sensitivity,
      });
      const total = check.rubric?.reduce((sum, item) => sum + item.points, 0) ?? 0;
      const ratio =
        r.criteria && total
          ? check.rubric.reduce(
              (sum, item) => sum + Math.max(0, Math.min(item.points, r.criteria[item.id] ?? 0)),
              0,
            ) / total
          : r.ratio;
      return {
        ratio: clamp01(ratio),
        feedback: r.feedback,
        details: r.criteria ? { criteria: r.criteria } : undefined,
      };
    } catch {
      // An evaluator outage must never become a wrong grade: queue it for a human instead.
      return QUEUED;
    }
  }
  if (checkType === AICheckType.Meaning && reference !== undefined) {
    const ratio = applySensitivity(similarity(text, reference), check.sensitivity);
    return { ratio, feedback: `Answer similarity: ${(ratio * 100).toFixed(1)}%` };
  }
  return QUEUED;
}

const THRESHOLDS: Partial<Record<CheckMethod, number>> = {
  [CheckMethod.Keywords]: 0.5,
  [CheckMethod.AI]: 0.5,
  [CheckMethod.Similarity]: 0.8,
};

export const freeTextHandler: QuestionTypeHandler<string> = {
  type: QuestionType.FreeText,
  description:
    'Open answer graded by exact match, keywords, regex, fuzzy similarity, AI or a human',
  response: 'string',
  threshold: (q) => THRESHOLDS[methodOf(q)] ?? 1,
  validate(q) {
    const c = q.check ?? {};
    const issues = [];
    if (c.method && !Object.values(CheckMethod).includes(c.method))
      issues.push(issue('check.method', `unknown check method "${c.method}"`));
    if (c.method === CheckMethod.Keywords && !c.keywords?.length)
      issues.push(issue('check.keywords', 'Keywords check needs at least one keyword'));
    if (c.method === CheckMethod.Regex) {
      if (!c.pattern) issues.push(issue('check.pattern', 'Regex check needs a pattern'));
      try {
        new RegExp(c.pattern ?? '', c.flags ?? 'i');
      } catch (e) {
        issues.push(issue('check.pattern', `invalid regular expression: ${(e as Error).message}`));
      }
    }
    if (
      (c.method === CheckMethod.Exact || c.method === CheckMethod.Similarity) &&
      !references(q).length
    )
      issues.push(
        issue('content.answers', `${c.method} check needs at least one reference answer`),
      );
    if (c.sensitivity !== undefined && (c.sensitivity < 0 || c.sensitivity > 1))
      issues.push(issue('check.sensitivity', 'sensitivity must be within [0, 1]'));
    if (q.minChar !== undefined && q.maxChar !== undefined && q.minChar > q.maxChar)
      issues.push(issue('minChar', 'minChar cannot exceed maxChar'));
    return issues;
  },
  parse: parseText,
  gradable: (q) => methodOf(q) !== undefined,
  async grade(q, text, ctx) {
    const check = q.check ?? {};
    switch (methodOf(q)) {
      case CheckMethod.Exact:
        return { ratio: textMatches(references(q), text, check.caseSensitive) ? 1 : 0 };
      case CheckMethod.Similarity:
        return { ratio: Math.max(...references(q).map((r) => similarity(text, r))) };
      case CheckMethod.Keywords: {
        const answer = normalize(text, check.caseSensitive);
        const keywords = check.keywords;
        const found = keywords.filter((k) => answer.includes(normalize(k, check.caseSensitive)));
        return {
          ratio: found.length / keywords.length,
          feedback: `Matched ${found.length} out of ${keywords.length} keywords`,
          details: { found },
        };
      }
      case CheckMethod.Regex:
        return { ratio: new RegExp(check.pattern, check.flags ?? 'i').test(text) ? 1 : 0 };
      case CheckMethod.AI:
        return aiGrade(q, text, ctx);
      default:
        return { ratio: 0, pending: true, feedback: 'This answer requires manual review' };
    }
  },
  solution: (q) => references(q)[0] ?? q.check?.keywords,
};

/** Accepted answers per blank; a question with plain `answers` is a single blank. */
const blanksOf = (q: QuestionDefinition): string[][] =>
  q.content.blanks ?? (references(q).length ? [references(q)] : []);

export const fillInTheBlankHandler: QuestionTypeHandler<string[]> = {
  type: QuestionType.FillInTheBlank,
  description: 'One or more blanks, each with its list of accepted answers',
  response: 'array of strings, one per blank (a plain string for a single blank)',
  validate(q) {
    const blanks = blanksOf(q);
    if (!blanks.length)
      return [issue('content.blanks', 'at least one blank with accepted answers is required')];
    return blanks.flatMap((b, i) =>
      b.length ? [] : [issue(`content.blanks[${i}]`, 'blank has no accepted answer')],
    );
  },
  parse(q, raw) {
    const values = Array.isArray(raw) ? raw : [raw];
    const count = blanksOf(q).length;
    if (values.length !== count) throw invalidResponse(`expected ${count} blank answer(s)`);
    return values.map((v) => {
      const text = requireString(v ?? '').trim();
      if (text.length > MAX_TEXT) throw invalidResponse('blank answer is too long');
      return text;
    });
  },
  gradable: (q) => blanksOf(q).length > 0,
  grade(q, values) {
    const blanks = blanksOf(q);
    const details = blanks.map((accepted, i) =>
      textMatches(accepted, values[i], q.check?.caseSensitive),
    );
    return { ratio: details.filter(Boolean).length / blanks.length, details };
  },
  present: (q) => ({ blanks: blanksOf(q).length }),
  solution: (q) => blanksOf(q).map((b) => b[0]),
};
