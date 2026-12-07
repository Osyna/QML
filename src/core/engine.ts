import { QmlError } from './errors';
import { GradeResult, HintReveal, Issue, Outcome, QuestionDefinition } from './model';
import {
  AnswerEvaluator,
  builtinHandlers,
  CodeRunner,
  issue,
  QuestionTypeHandler,
} from './question-types';
import { clamp01, createRng, round } from './util';
import { instantiate } from './variants';
import { message } from './messages';
import { GradeContext } from './question-types/handler';

export interface Graded<R = unknown> {
  /** Normalised response (option ids, numbers, mappings...). */
  response: R;
  result: GradeResult;
}

export interface PublicQuestion {
  id?: number | string;
  type: string;
  text: string;
  multimedia?: string;
  points: number;
  timeLimit?: number;
  minChar?: number;
  maxChar?: number;
  difficulty?: string;
  category?: string;
  tags?: string[];
  /** Hint costs are public; hint texts only once revealed. */
  hints: { index: number; cost: number; text?: string }[];
  [typeSpecific: string]: unknown;
}

export interface EngineOptions {
  /** Extra or overriding question types. */
  handlers?: QuestionTypeHandler<any>[];
  /** AI grader used by `check.method = "AI"`. */
  evaluator?: AnswerEvaluator;
  codeRunner?: CodeRunner;
  transcriber?: GradeContext['transcriber'];
}

/**
 * The QML engine: validates question definitions, parses and grades responses,
 * and renders safe public views. Pure and dependency-free: runs in Node, browsers,
 * workers, React Native or edge runtimes.
 */
export class QmlEngine {
  private readonly handlers = new Map<string, QuestionTypeHandler<any>>();
  readonly evaluator?: AnswerEvaluator;
  readonly codeRunner?: CodeRunner;
  readonly transcriber?: GradeContext['transcriber'];

  constructor(options: EngineOptions = {}) {
    [...builtinHandlers, ...(options.handlers ?? [])].forEach((h) => this.register(h));
    this.evaluator = options.evaluator;
    this.codeRunner = options.codeRunner;
    this.transcriber = options.transcriber;
  }

  register(handler: QuestionTypeHandler<any>): this {
    this.handlers.set(handler.type, handler);
    return this;
  }

  handler(type: string): QuestionTypeHandler<any> {
    const h = this.handlers.get(type);
    if (!h) throw new QmlError('UNKNOWN_TYPE', `Unknown question type "${type}"`);
    return h;
  }

  /** Supported types with the response shape each expects. */
  catalog() {
    return [...this.handlers.values()].map(({ type, description, response }) => ({
      type,
      description,
      response,
    }));
  }

  validateQuestion(q: QuestionDefinition): Issue[] {
    if (!q || typeof q !== 'object') return [issue('', 'question must be an object')];
    const h = this.handlers.get(q.type);
    if (!h) return [issue('type', `unknown question type "${q.type}"`)];
    if (!q.content || typeof q.content.text !== 'string' || !q.content.text.trim())
      return [issue('content.text', 'question text is required')];
    if (q.content.variables) {
      // Templates ("{{= a * b}}") are only checkable once drawn: validate a sample variant.
      try {
        q = instantiate(q, 0);
      } catch (e) {
        return [issue('content.variables', (e as Error).message)];
      }
    }
    const issues = [...h.validate(q)];
    if (q.points !== undefined && !(q.points >= 0))
      issues.push(issue('points', 'points must be >= 0'));
    const threshold = q.check?.threshold;
    if (threshold !== undefined && !(threshold >= 0 && threshold <= 1))
      issues.push(issue('check.threshold', 'threshold must be within [0, 1]'));
    const rubric = q.check?.rubric;
    if (rubric) {
      const ids = new Set<string>();
      for (const criterion of rubric) {
        if (!criterion.id || ids.has(criterion.id))
          issues.push(issue('check.rubric', 'criterion ids must be unique'));
        ids.add(criterion.id);
        if (!(criterion.points > 0) || !Number.isFinite(criterion.points))
          issues.push(issue('check.rubric', 'criterion points must be positive'));
      }
      const total = rubric.reduce((sum, criterion) => sum + criterion.points, 0);
      if (q.points !== undefined && q.points !== total)
        issues.push(issue('points', 'points must match rubric total'));
    }
    for (const [locale, translation] of Object.entries(q.content.i18n ?? {})) {
      if (translation.answers && translation.answers.length > (q.content.answers?.length ?? 0))
        issues.push(issue(`content.i18n.${locale}.answers`, 'translation has too many answers'));
    }
    (q.content.hints ?? []).forEach((hint, i) => {
      if (!hint?.hintText)
        issues.push(issue(`content.hints[${i}].hintText`, 'hint text is required'));
      if (hint?.cost !== undefined && !(hint.cost >= 0))
        issues.push(issue(`content.hints[${i}].cost`, 'cost must be >= 0'));
    });
    return issues;
  }

  assertValidQuestion(q: QuestionDefinition): void {
    const issues = this.validateQuestion(q);
    if (issues.length)
      throw new QmlError('INVALID_DEFINITION', 'Invalid question definition', issues);
  }

  /** Points a question is worth (0 for survey / informational questions). */
  maxScore(q: QuestionDefinition): number {
    if (q.check?.rubric && this.handler(q.type).gradable(q))
      return q.check.rubric.reduce((sum, item) => sum + item.points, 0);
    return q.points !== 0 && this.handler(q.type).gradable(q) ? (q.points ?? 1) : 0;
  }

  async grade(
    q: QuestionDefinition,
    raw: unknown,
    options: { usedHints?: number[]; locale?: string } = {},
  ): Promise<Graded> {
    const h = this.handler(q.type);
    const response = h.parse(q, raw);
    const hints = q.content.hints ?? [];
    const usedHints = [...new Set(options.usedHints ?? [])].filter(
      (i) => Number.isInteger(i) && i >= 0 && i < hints.length,
    );
    const max = this.maxScore(q);

    if (!max) {
      return {
        response,
        result: this.result(
          'recorded',
          0,
          0,
          q.content.feedback?.correct,
          {
            usedHints,
            hintCost: 0,
          },
          options.locale,
        ),
      };
    }

    const verdict = await h.grade(q, response, {
      evaluator: this.evaluator,
      codeRunner: this.codeRunner,
      transcriber: this.transcriber,
    });
    let ratio = clamp01(verdict.ratio);
    const threshold = q.check?.threshold ?? h.threshold?.(q) ?? 1;
    const isCorrect = !verdict.pending && ratio >= threshold - 1e-9;
    if (q.check?.partialCredit === false) ratio = isCorrect ? 1 : 0;
    const outcome: Outcome = verdict.pending
      ? 'pending'
      : isCorrect
        ? 'correct'
        : ratio > 0
          ? 'partial'
          : 'incorrect';

    const hintCost = round(usedHints.reduce((sum, i) => sum + (hints[i].cost ?? 0), 0));
    const penalty = outcome === 'incorrect' ? (q.check?.penalty ?? 0) : 0;
    const score = penalty ? -penalty : Math.max(0, ratio * max - hintCost);
    const fb = q.content.feedback ?? {};
    const message =
      {
        correct: fb.correct,
        partial: fb.partial ?? fb.incorrect,
        incorrect: fb.incorrect,
      }[outcome] ?? verdict.feedback;

    const result = this.result(
      outcome,
      score,
      max,
      message,
      {
        usedHints,
        hintCost,
        details: verdict.details,
      },
      options.locale,
    );
    if ((outcome === 'incorrect' || outcome === 'partial') && q.autoHints) {
      const index = hints.findIndex((_, i) => !usedHints.includes(i));
      if (index >= 0)
        result.hint = { index, text: hints[index].hintText, cost: hints[index].cost ?? 0 };
    }
    return { response, result };
  }

  review(
    q: QuestionDefinition,
    previous: GradeResult | undefined,
    input: {
      score?: number;
      criteria?: Record<string, number>;
      feedback?: string;
      locale?: string;
    },
    options: { locale?: string } = {},
  ): GradeResult {
    const max = this.maxScore(q);
    let score = input.score ?? 0;
    if (input.criteria) {
      const rubric = q.check?.rubric ?? [];
      score = 0;
      for (const [id, value] of Object.entries(input.criteria)) {
        const criterion = rubric.find((item) => item.id === id);
        if (!criterion || !Number.isFinite(value) || value < 0 || value > criterion.points)
          throw new QmlError('INVALID_RESPONSE', 'Invalid rubric criterion score');
        score += value;
      }
    }
    if (!Number.isFinite(score) || score < 0 || score > max)
      throw new QmlError('INVALID_RESPONSE', 'Invalid review score');
    const outcome: Outcome = score === 0 ? 'incorrect' : score >= max ? 'correct' : 'partial';
    return this.result(
      outcome,
      score,
      max,
      input.feedback,
      {
        usedHints: previous?.usedHints,
        hintCost: previous?.hintCost ?? 0,
        details: { reviewed: true, previous: previous?.outcome, criteria: input.criteria },
      },
      options.locale ?? input.locale,
    );
  }

  /** Synthetic result for timeouts, skips and manual reviews. */
  result(
    outcome: Outcome,
    score: number,
    maxScore: number,
    feedback?: string,
    extra: Partial<GradeResult> = {},
    locale?: string,
  ): GradeResult {
    return {
      outcome,
      isCorrect: outcome === 'correct',
      score: round(score),
      maxScore,
      percentage: maxScore ? round((score / maxScore) * 100) : 0,
      feedback: feedback ?? message(`outcome.${outcome}`, locale),
      hintCost: 0,
      ...extra,
    };
  }

  hint(q: QuestionDefinition, index: number): HintReveal {
    const hint = q.content.hints?.[index];
    if (!hint) throw new QmlError('NO_HINT', 'No more hints for this question');
    return { index, text: hint.hintText, cost: hint.cost ?? 0 };
  }

  /** Respondent-safe view of a question: correct answers, feedback and checks are never included. */
  present(
    q: QuestionDefinition,
    options: { seed?: number; revealedHints?: number[] } = {},
  ): PublicQuestion {
    const h = this.handler(q.type);
    const revealed = options.revealedHints ?? [];
    return {
      id: q.id,
      type: q.type,
      text: q.content.text,
      multimedia: q.content.multimedia,
      points: this.maxScore(q),
      timeLimit: q.timeLimit ?? undefined,
      minChar: q.minChar ?? undefined,
      maxChar: q.maxChar ?? undefined,
      difficulty: q.difficulty ?? undefined,
      category: q.category ?? undefined,
      tags: q.content.tags,
      hints: (q.content.hints ?? []).map((hint, index) => ({
        index,
        cost: hint.cost ?? 0,
        text: revealed.includes(index) ? hint.hintText : undefined,
      })),
      ...h.present?.(q, createRng(options.seed ?? 0)),
    };
  }

  solution(q: QuestionDefinition): unknown {
    return this.handler(q.type).solution?.(q);
  }
}
