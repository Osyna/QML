import { Choice, Issue, QuestionDefinition } from '../model';
import { invalidResponse } from '../errors';
import { normalize } from '../util';

/** Pluggable AI grader (OpenAI, Anthropic, local model...). */
export interface AnswerEvaluator {
  evaluate(request: {
    question: QuestionDefinition;
    answer: string;
    reference?: string;
    checkType: string;
    prompt?: string;
    sensitivity?: number;
    rubric?: NonNullable<QuestionDefinition['check']>['rubric'];
  }): Promise<{ ratio: number; feedback?: string; criteria?: Record<string, number> }>;
}

export interface CodeRunner {
  run(request: {
    language: string;
    source: string;
    tests: { input: string; output: string; hidden?: boolean; points?: number }[];
  }): Promise<{ results: { passed: boolean; output?: string; error?: string }[] }>;
}

export interface GradeContext {
  evaluator?: AnswerEvaluator;
  codeRunner?: CodeRunner;
  transcriber?: { transcribe(input: { url: string; mimeType?: string }): Promise<string> };
}

/** Raw handler verdict: `ratio` in [0, 1] of the question's points. */
export interface PartialGrade {
  ratio: number;
  pending?: boolean;
  feedback?: string;
  details?: unknown;
}

/**
 * Everything the engine needs to support a question type. Register your own
 * with `engine.register(handler)` to add a type without touching the core.
 */
export interface QuestionTypeHandler<R = unknown> {
  type: string;
  description: string;
  /** Shape of the response clients must send, for integrators. */
  response: string;
  /** Ratio at which an answer counts as correct (default 1); `check.threshold` overrides it. */
  threshold?(q: QuestionDefinition): number;
  validate(q: QuestionDefinition): Issue[];
  /** Validate and normalise a raw client response; throws INVALID_RESPONSE. */
  parse(q: QuestionDefinition, raw: unknown): R;
  gradable(q: QuestionDefinition): boolean;
  grade(
    q: QuestionDefinition,
    response: R,
    ctx: GradeContext,
  ): PartialGrade | Promise<PartialGrade>;
  /** Type-specific public content (never leaks correct answers). */
  present?(q: QuestionDefinition, rng: () => number): Record<string, unknown>;
  /** Expected answer, shown in results when feedback is enabled. */
  solution?(q: QuestionDefinition): unknown;
}

export const issue = (path: string, message: string): Issue => ({ path, message });

export const optionId = (c: Choice): string => c.id ?? c.answerText;

export function requireString(raw: unknown, what = 'response'): string {
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  if (typeof raw !== 'string') throw invalidResponse(`${what} must be a string`);
  return raw;
}

export function requireNumber(raw: unknown): number {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n))
    throw invalidResponse('response must be a number');
  return n;
}

/** Find a choice by id, falling back to a case/accent-insensitive match on id or text. */
export function findChoice(choices: Choice[], value: string): Choice | undefined {
  const exact = choices.find((c) => optionId(c) === value);
  if (exact) return exact;
  const n = normalize(value);
  return choices.find((c) => normalize(optionId(c)) === n || normalize(c.answerText) === n);
}

export const textMatches = (accepted: string[], value: string, caseSensitive = false): boolean =>
  accepted.some((a) => normalize(a, caseSensitive) === normalize(value, caseSensitive));
