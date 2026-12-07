import { QmlEngine } from './engine';
import { QmlError } from './errors';
import { advance, DONE, FlowRuntime, matchBranch, Program, start } from './flow';
import { Difficulty, GradeResult, HintReveal, QuestionDefinition, QuestionRef } from './model';
import { createRng, round } from './util';
import { estimate, information, parameters } from './irt';

/** Hard cap on recorded steps so a `goto` retry loop can never run forever. */
export const MAX_STEPS = 1000;
/** Network slack granted on per-question time limits, in seconds. */
const TIME_GRACE = 2;

export type SessionStatus = 'active' | 'completed' | 'expired';

export interface StepRecord {
  pc: number;
  questionId: QuestionRef;
  response?: unknown;
  result: GradeResult;
  attempts: number;
  hints: number[];
  answeredAt: string;
  timeSpent?: number;
  answerId?: number | string;
}

/**
 * Complete runtime state of one respondent, plain JSON. The same functions drive it
 * on a server, in a browser (offline practice) or in a mobile app.
 */
export interface SessionState {
  program: Program;
  pc: number;
  status: SessionStatus;
  steps: StepRecord[];
  /** Failed attempts and revealed hints on the current question. */
  attempts: number;
  hints: number[];
  askedAt: string;
  expiresAt?: string;
  totalScore: number;
  maxScore: number;
  pendingReview: number;
  vars: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  context?: Record<string, unknown>;
  ability?: { theta: number; se: number };
  locale?: string;
  timeFactor?: number;
  adaptive?: Record<number, { asked: QuestionRef[]; current?: QuestionRef; level: Difficulty }>;
}

export interface StepOutcome {
  result: GradeResult;
  /** autoHints: the same question must be answered again, with `result.hint` revealed. */
  retry: boolean;
  step?: StepRecord;
  done: boolean;
}

export interface AnswerOptions {
  now?: Date;
  /** Step and attempt the client believes it answers (from the session view): guard double submits. */
  step?: number;
  attempt?: number;
  /** Hints the client claims it used (batch / offline mode). */
  usedHints?: number[];
  /** Client-measured seconds; server-measured time is used when omitted. */
  timeSpent?: number;
  /** Batch mode: no second attempt, so autoHints never asks for a retry. */
  noRetry?: boolean;
  locale?: string;
}
export function sessionScope(state: SessionState): Record<string, unknown> {
  const answers: Record<string, unknown> = {};
  const outcomes: Record<string, unknown> = {};
  for (const step of state.steps) {
    answers[String(step.questionId)] = step.response;
    outcomes[String(step.questionId)] = step.result.outcome;
  }
  const last = state.steps[state.steps.length - 1]?.result;
  return {
    ...state.context,
    vars: state.vars ?? {},
    metadata: state.metadata ?? {},
    score: state.totalScore,
    maxScore: state.maxScore,
    percentage: state.maxScore ? (state.totalScore / state.maxScore) * 100 : 0,
    answers,
    outcomes,
    last: last ? { outcome: last.outcome, score: last.score } : {},
    steps: state.steps.length,
    ...(state.ability ? { ability: state.ability } : {}),
  };
}

function runtime(state: SessionState): FlowRuntime {
  state.vars ??= {};
  state.adaptive ??= {};
  return {
    vars: state.vars,
    scope: () => sessionScope(state),
    draw: (pc, instruction) => {
      const progress = (state.adaptive[pc] ??= { asked: [], level: instruction.start });
      if (instruction.model === 'irt') {
        const responses = state.steps
          .filter(
            (step) =>
              step.pc === pc && progress.asked.some((id) => String(id) === String(step.questionId)),
          )
          .map((step) => ({
            item: parameters(step.questionId, instruction.levels, instruction.irt),
            correct: step.result.maxScore > 0 && step.result.score / step.result.maxScore >= 0.5,
          }));
        state.ability = estimate(responses);
        if (progress.asked.length >= instruction.pick) return false;
        if (
          responses.length >= (instruction.minItems ?? 1) &&
          instruction.targetSe !== undefined &&
          state.ability.se <= instruction.targetSe
        )
          return false;
        const available = Object.values(instruction.levels)
          .flat()
          .filter((id) => !progress.asked.some((asked) => String(asked) === String(id)));
        if (!available.length) return false;
        available.sort(
          (a, b) =>
            information(state.ability.theta, parameters(b, instruction.levels, instruction.irt)) -
            information(state.ability.theta, parameters(a, instruction.levels, instruction.irt)),
        );
        progress.current = available[0];
        progress.asked.push(progress.current);
        return true;
      }
      if (progress.asked.length >= instruction.pick) return false;
      const levels = Object.values(Difficulty);
      if (progress.asked.length) {
        const outcome = state.steps[state.steps.length - 1]?.result.outcome;
        const change =
          outcome === 'correct'
            ? 1
            : ['incorrect', 'partial', 'timeout', 'skipped'].includes(outcome)
              ? -1
              : 0;
        progress.level =
          levels[Math.max(0, Math.min(levels.length - 1, levels.indexOf(progress.level) + change))];
      }
      const target = levels.indexOf(progress.level);
      const candidates = levels
        .map((level, index) => ({
          level,
          index,
          available: instruction.levels[level].filter(
            (id) => !progress.asked.some((asked) => String(asked) === String(id)),
          ),
        }))
        .filter((entry) => entry.available.length)
        .sort((a, b) => Math.abs(a.index - target) - Math.abs(b.index - target));
      if (!candidates.length) return false;
      const selected = candidates[0];
      progress.level = selected.level;
      progress.current =
        selected.available[
          Math.floor(
            createRng(instruction.seed + progress.asked.length)() * selected.available.length,
          )
        ];
      progress.asked.push(progress.current);
      return true;
    },
  };
}

export function createSession(
  program: Program,
  options: {
    now?: Date;
    timeLimit?: number;
    timeFactor?: number;
    metadata?: Record<string, unknown>;
    context?: Record<string, unknown>;
    locale?: string;
  } = {},
): SessionState {
  const now = options.now ?? new Date();
  const state: SessionState = {
    program,
    pc: DONE,
    status: 'active',
    steps: [],
    attempts: 0,
    hints: [],
    askedAt: now.toISOString(),
    expiresAt: options.timeLimit
      ? new Date(now.getTime() + options.timeLimit * (options.timeFactor ?? 1) * 1000).toISOString()
      : undefined,
    totalScore: 0,
    maxScore: 0,
    pendingReview: 0,
    vars: {},
    metadata: options.metadata,
    context: options.context,
    locale: options.locale,
    timeFactor: options.timeFactor,
  };
  state.pc = start(program, runtime(state));
  if (state.pc === DONE) state.status = 'completed';
  return state;
}

export const currentQuestion = (state: SessionState): QuestionRef | undefined => {
  if (state.status !== 'active' || state.pc === DONE) return undefined;
  const instruction = state.program.code[state.pc];
  return instruction?.op === 'ask'
    ? instruction.question
    : instruction?.op === 'adaptive'
      ? state.adaptive?.[state.pc]?.current
      : undefined;
};

/** Closes the session when its time limit has passed; returns true if it just expired. */
export function expire(state: SessionState, now = new Date()): boolean {
  if (state.status !== 'active' || !state.expiresAt || now.getTime() <= Date.parse(state.expiresAt))
    return false;
  state.status = 'expired';
  state.pc = DONE;
  return true;
}

function assertCurrent(
  state: SessionState,
  question: QuestionDefinition,
  step?: number,
  attempt?: number,
): void {
  if (state.status !== 'active') throw new QmlError('SESSION_CLOSED', `Session is ${state.status}`);
  if (step !== undefined && step !== state.steps.length)
    throw new QmlError(
      'STEP_MISMATCH',
      `Expected an answer for step ${state.steps.length}, got step ${step}`,
    );
  if (attempt !== undefined && attempt !== state.attempts)
    throw new QmlError(
      'STEP_MISMATCH',
      `Expected attempt ${state.attempts}, got attempt ${attempt}`,
    );
  if (String(question.id) !== String(currentQuestion(state)))
    throw new QmlError('STEP_MISMATCH', `Question ${question.id} is not the current question`);
}

/** Reveal the next hint of the current question; its cost is deducted when it is answered. */
export function revealHint(
  engine: QmlEngine,
  state: SessionState,
  question: QuestionDefinition,
): HintReveal {
  assertCurrent(state, question);
  const index = (question.content.hints ?? []).findIndex((_, i) => !state.hints.includes(i));
  const hint = engine.hint(question, index);
  state.hints.push(index);
  return hint;
}

function recompute(state: SessionState): void {
  state.totalScore = round(state.steps.reduce((s, st) => s + st.result.score, 0));
  state.maxScore = round(state.steps.reduce((s, st) => s + st.result.maxScore, 0));
  state.pendingReview = state.steps.filter((st) => st.result.outcome === 'pending').length;
}

function record(
  state: SessionState,
  step: StepRecord,
  key: string | undefined,
  now: Date,
): StepOutcome {
  state.steps.push(step);
  recompute(state);
  state.pc =
    state.steps.length >= MAX_STEPS ? DONE : advance(state.program, state.pc, key, runtime(state));
  state.attempts = 0;
  state.hints = [];
  state.askedAt = now.toISOString();
  if (state.pc === DONE) state.status = 'completed';
  return { result: step.result, retry: false, step, done: state.pc === DONE };
}

const branchKeys = (state: SessionState): string[] =>
  Object.keys(
    (state.program.code[state.pc] as { branches?: Record<string, number> }).branches ?? {},
  );

/** Grade the answer to the current question and move along the flow. Mutates `state`. */
export async function answer(
  engine: QmlEngine,
  state: SessionState,
  question: QuestionDefinition,
  raw: unknown,
  options: AnswerOptions = {},
): Promise<StepOutcome> {
  const now = options.now ?? new Date();
  assertCurrent(state, question, options.step, options.attempt);
  const hints = [...new Set([...state.hints, ...(options.usedHints ?? [])])];
  const graded = await engine.grade(question, raw, {
    usedHints: hints,
    locale: options.locale ?? state.locale,
  });
  let result = graded.result;
  const elapsed = (now.getTime() - Date.parse(state.askedAt)) / 1000;
  const timeSpent = options.timeSpent ?? round(elapsed);

  if (
    options.timeSpent === undefined &&
    question.timeLimit &&
    elapsed > question.timeLimit * (state.timeFactor ?? 1) + TIME_GRACE
  ) {
    result = engine.result(
      'timeout',
      0,
      result.maxScore,
      undefined,
      { usedHints: hints },
      options.locale ?? state.locale,
    );
  } else if (result.hint && !options.noRetry) {
    state.attempts++;
    state.hints.push(result.hint.index);
    return { result, retry: true, done: false };
  }

  const step: StepRecord = {
    pc: state.pc,
    questionId: question.id,
    response: graded.response,
    result,
    attempts: state.attempts + 1,
    hints,
    answeredAt: now.toISOString(),
    timeSpent,
  };
  return record(state, step, matchBranch(branchKeys(state), graded.response, result), now);
}

/** Record the current question as unanswered (batch submissions with gaps). */
export function skip(
  engine: QmlEngine,
  state: SessionState,
  question: QuestionDefinition,
  now = new Date(),
): StepOutcome {
  assertCurrent(state, question);
  const result = engine.result(
    'skipped',
    0,
    engine.maxScore(question),
    undefined,
    {},
    state.locale,
  );
  const step: StepRecord = {
    pc: state.pc,
    questionId: question.id,
    result,
    attempts: 0,
    hints: [],
    answeredAt: now.toISOString(),
  };
  return record(state, step, matchBranch(branchKeys(state), undefined, result), now);
}

export interface Submission {
  questionId: QuestionRef;
  userAnswer?: unknown;
  usedHints?: number[];
  timeSpent?: number;
}

/**
 * Batch mode: replay the flow with answers keyed by question id. Branches are evaluated
 * server-side, so answers to questions off the respondent's path are ignored.
 */
export async function submitAll(
  engine: QmlEngine,
  state: SessionState,
  getQuestion: (ref: QuestionRef) => QuestionDefinition,
  submissions: Submission[],
  now = new Date(),
): Promise<StepRecord[]> {
  const queue = [...submissions];
  const recorded: StepRecord[] = [];
  while (state.status === 'active') {
    const question = getQuestion(currentQuestion(state));
    const i = queue.findIndex((s) => String(s.questionId) === String(question.id));
    if (i < 0) {
      recorded.push(skip(engine, state, question, now).step);
      continue;
    }
    const [s] = queue.splice(i, 1);
    const outcome = await answer(engine, state, question, s.userAnswer, {
      now,
      usedHints: s.usedHints,
      // Client-reported timing: the server cannot time questions it never presented.
      timeSpent: s.timeSpent ?? 0,
      noRetry: true,
    }).catch((e) => {
      if (e instanceof QmlError && e.code === 'INVALID_RESPONSE')
        throw new QmlError(e.code, `Question ${question.id}: ${e.message}`, [
          { path: `answers[${submissions.indexOf(s)}]`, message: e.message },
        ]);
      throw e;
    });
    recorded.push(outcome.step);
  }
  return recorded;
}

/** Replace the grade of a step (manual review, AI re-grade) and refresh totals. */
export function rescore(state: SessionState, stepIndex: number, result: GradeResult): void {
  state.steps[stepIndex].result = result;
  recompute(state);
}

export interface PassCriteria {
  passPercentage?: number;
  passPoints?: number;
}

/** undefined while answers await review or when the questionnaire has no pass mark. */
export function passed(state: SessionState, criteria: PassCriteria): boolean | undefined {
  if (state.pendingReview) return undefined;
  if (criteria.passPercentage != null)
    return (
      state.maxScore > 0 &&
      (state.totalScore / state.maxScore) * 100 >= criteria.passPercentage - 1e-9
    );
  if (criteria.passPoints != null) return state.totalScore >= criteria.passPoints;
  return undefined;
}
