import { QmlError } from './errors';
import { Difficulty, GradeResult, Issue, PathNode, PathNodeType, QuestionRef } from './model';
import { compileExpression, evaluate } from './expr';
import { issue } from './question-types';
import { shuffle } from './util';

/**
 * Questionnaire flows (Ideas.md "Qpath") compile into a flat program: a list of
 * instructions plus a program counter. The whole runtime state of a respondent is
 * one integer, so sessions are tiny, serialisable and resumable anywhere.
 */
export type Instruction =
  | { op: 'ask'; question: QuestionRef; branches?: Record<string, number>; exit?: number }
  | { op: 'jump'; to: number }
  | { op: 'set'; assign: Record<string, string> }
  | { op: 'branch'; when: string; else: number }
  | {
      op: 'adaptive';
      levels: Record<Difficulty, QuestionRef[]>;
      pick: number;
      start: Difficulty;
      seed: number;
      model?: 'levels' | 'irt';
      minItems?: number;
      targetSe?: number;
      irt?: Record<string, { a?: number; b: number; c?: number }>;
    }
  | { op: 'end' };

export interface Program {
  code: Instruction[];
  labels: Record<string, number>;
}

export const DONE = -1;

const asList = (branch: PathNode | PathNode[]): PathNode[] =>
  Array.isArray(branch) ? branch : [branch];

export interface ExpandOptions {
  rng: () => number;
  /** Question ids of each QuestionPool referenced by `pool` nodes. */
  pools?: Record<number, QuestionRef[]>;
  difficulties?: Record<string, string>;
  irt?: Record<string, { a?: number; b: number; c?: number }>;
  /** Keep every node (ignore pick and shuffle): used to validate the whole structure. */
  drawAll?: boolean;
}

/** Ids of every QuestionPool a flow draws from, so adapters can prefetch them in one query. */
export function poolIds(nodes: PathNode[]): number[] {
  const ids = new Set<number>();
  const visit = (list: PathNode[]) =>
    list?.forEach((n) => {
      if (
        (n?.type === PathNodeType.Pool || n?.type === PathNodeType.Adaptive) &&
        n.pool !== undefined
      )
        ids.add(n.pool);
      visit(n?.nodes);
      Object.values(n?.answers ?? {}).forEach((b) => visit(asList(b)));
      if (n?.then) visit(asList(n.then));
      if (n?.else) visit(asList(n.else));
    });
  visit(nodes);
  return [...ids];
}

/** Ids of every question a flow references directly (pools excluded). */
export function questionRefs(program: Program): QuestionRef[] {
  return [
    ...new Set(
      program.code.flatMap((i) =>
        i.op === 'ask' ? [i.question] : i.op === 'adaptive' ? Object.values(i.levels).flat() : [],
      ),
    ),
  ];
}

/** Resolve randomness: draw `pool` questions and `group` subsets with a seeded RNG. */
export function expandFlow(nodes: PathNode[], options: ExpandOptions): PathNode[] {
  const draw = <T>(items: T[], node: PathNode): T[] => {
    if (node.pick !== undefined && (!Number.isInteger(node.pick) || node.pick < 1))
      throw new QmlError('INVALID_DEFINITION', 'pick must be a positive integer');
    if (options.drawAll) return items;
    const shuffled =
      (node.shuffle ?? node.pick !== undefined) ? shuffle(items, options.rng) : items;
    return node.pick !== undefined ? shuffled.slice(0, node.pick) : shuffled;
  };
  return (nodes ?? []).map((node) => {
    if (node?.type === PathNodeType.Adaptive) {
      const ids = options.pools?.[node.pool];
      if (!ids) throw new QmlError('INVALID_DEFINITION', `Question pool ${node.pool} not found`);
      const levels = Object.fromEntries(
        Object.values(Difficulty).map((level) => [level, []]),
      ) as Record<Difficulty, QuestionRef[]>;
      for (const id of ids) {
        const difficulty = options.difficulties?.[String(id)] as Difficulty;
        (levels[difficulty] ?? levels[Difficulty.Medium]).push(id);
      }
      return { ...node, levels, irt: options.irt, seed: Math.floor(options.rng() * 0x7fffffff) };
    }
    if (node?.type === PathNodeType.If)
      return {
        ...node,
        then: node.then && expandFlow(asList(node.then), options),
        else: node.else && expandFlow(asList(node.else), options),
      };
    if (node?.type === PathNodeType.Pool) {
      const ids = options.pools?.[node.pool];
      if (!ids) throw new QmlError('INVALID_DEFINITION', `Question pool ${node.pool} not found`);
      return {
        type: PathNodeType.Group,
        label: node.label,
        nodes: draw(ids, node).map((question) => ({ type: PathNodeType.Question, question })),
      };
    }
    if (node?.type === PathNodeType.Group)
      return {
        type: PathNodeType.Group,
        label: node.label,
        nodes: expandFlow(draw(node.nodes ?? [], node), options),
      };
    if (node?.type === PathNodeType.Path && node.answers)
      return {
        ...node,
        answers: Object.fromEntries(
          Object.entries(node.answers).map(([key, branch]) => [
            key,
            expandFlow(asList(branch), options),
          ]),
        ),
      };
    return node;
  });
}

/** Compile a flow; returns the issues instead of throwing so editors can show them all. */
export function checkFlow(nodes: PathNode[]): { program: Program; issues: Issue[] } {
  const code: Instruction[] = [];
  const labels: Record<string, number> = {};
  const gotos: { at: number; label: string; path: string }[] = [];
  const issues: Issue[] = [];

  const emitAll = (list: PathNode[], path: string, breaks: number[] | null) =>
    list.forEach((node, i) => emit(node, `${path}[${i}]`, breaks));

  function emit(node: PathNode, path: string, breaks: number[] | null): void {
    if (!node || typeof node !== 'object')
      return void issues.push(issue(path, 'node must be an object'));
    if (node.label !== undefined) {
      if (node.label in labels)
        issues.push(issue(`${path}.label`, `duplicate label "${node.label}"`));
      labels[node.label] = code.length;
    }
    if (node.type === PathNodeType.Set || node.type === PathNodeType.If) {
      try {
        for (const expr of node.type === PathNodeType.Set
          ? Object.values(node.set ?? {})
          : [node.when ?? ''])
          compileExpression(expr);
      } catch {
        issues.push(issue(path, 'invalid expression'));
      }
    }
    switch (node.type) {
      case PathNodeType.Set:
        code.push({ op: 'set', assign: node.set ?? {} });
        return;
      case PathNodeType.If: {
        const branch: Instruction & { op: 'branch' } = {
          op: 'branch',
          when: node.when ?? '',
          else: 0,
        };
        code.push(branch);
        if (node.then) emitAll(asList(node.then), `${path}.then`, breaks);
        const jump = code.push({ op: 'jump', to: DONE }) - 1;
        branch.else = code.length;
        if (node.else) emitAll(asList(node.else), `${path}.else`, breaks);
        (code[jump] as { to: number }).to = code.length;
        return;
      }
      case PathNodeType.Adaptive:
        if (!node.levels || !Number.isInteger(node.pick) || node.pick < 1) {
          issues.push(issue(path, 'adaptive nodes require an expanded pool and positive pick'));
          return;
        }
        if (node.model !== undefined && node.model !== 'irt' && node.model !== 'levels')
          issues.push(issue(`${path}.model`, 'unknown adaptive model'));
        if (node.minItems !== undefined && (!Number.isInteger(node.minItems) || node.minItems < 1))
          issues.push(issue(`${path}.minItems`, 'minItems must be a positive integer'));
        if (node.targetSe !== undefined && (!Number.isFinite(node.targetSe) || node.targetSe <= 0))
          issues.push(issue(`${path}.targetSe`, 'targetSe must be positive'));
        for (const item of Object.values(node.irt ?? {})) {
          if (
            !Number.isFinite(item.b) ||
            (item.a !== undefined && (!Number.isFinite(item.a) || item.a <= 0)) ||
            (item.c !== undefined && (!Number.isFinite(item.c) || item.c < 0 || item.c >= 1))
          )
            issues.push(issue(`${path}.irt`, 'invalid IRT parameters'));
        }
        code.push({
          op: 'adaptive',
          levels: node.levels,
          pick: node.pick,
          start: node.start ?? Difficulty.Medium,
          seed: node.seed ?? 0,
          model: node.model,
          minItems: node.minItems,
          targetSe: node.targetSe,
          irt: node.irt,
        });
        return;
      case PathNodeType.Question:
        if (node.question === undefined)
          return void issues.push(issue(`${path}.question`, 'question is required'));
        code.push({ op: 'ask', question: node.question });
        return;
      case PathNodeType.Path: {
        if (node.question === undefined)
          return void issues.push(issue(`${path}.question`, 'question is required'));
        const ask: Instruction & { op: 'ask' } = {
          op: 'ask',
          question: node.question,
          branches: {},
        };
        code.push(ask);
        const exits: number[] = [];
        for (const [key, branch] of Object.entries(node.answers ?? {})) {
          ask.branches[key] = code.length;
          emitAll(asList(branch), `${path}.answers.${key}`, exits);
          exits.push(code.push({ op: 'jump', to: DONE }) - 1);
        }
        ask.exit = code.length;
        exits.forEach((at) => ((code[at] as { to: number }).to = ask.exit));
        return;
      }
      case PathNodeType.Break:
        // At top level there is no path to leave: break simply continues.
        if (breaks) breaks.push(code.push({ op: 'jump', to: DONE }) - 1);
        return;
      case PathNodeType.End:
        code.push({ op: 'end' });
        return;
      case PathNodeType.Goto:
        if (!node.gotoLabel)
          return void issues.push(issue(`${path}.gotoLabel`, 'gotoLabel is required'));
        gotos.push({ at: code.push({ op: 'jump', to: DONE }) - 1, label: node.gotoLabel, path });
        return;
      case PathNodeType.Group:
        emitAll(node.nodes ?? [], `${path}.nodes`, breaks);
        return;
      case PathNodeType.Pool:
        issues.push(issue(path, 'pool nodes must be expanded before compiling (expandFlow)'));
        return;
      default:
        issues.push(issue(`${path}.type`, `unknown node type "${node.type}"`));
    }
  }

  emitAll(nodes ?? [], 'pool', null);
  for (const g of gotos) {
    if (g.label in labels) (code[g.at] as { to: number }).to = labels[g.label];
    else issues.push(issue(`${g.path}.gotoLabel`, `unknown label "${g.label}"`));
  }
  const program = { code, labels };
  code.forEach((ins, at) => {
    if (ins.op === 'jump' && settle(program, at, true) === LOOP)
      issues.push(issue('pool', `goto loop without any question (instruction ${at})`));
  });
  return { program, issues };
}

export function compileFlow(nodes: PathNode[]): Program {
  const { program, issues } = checkFlow(nodes);
  if (issues.length) throw new QmlError('INVALID_DEFINITION', 'Invalid questionnaire flow', issues);
  return program;
}

const LOOP = -2;

/** Follow jumps from `pc` to the next question to ask (or DONE). */
export interface FlowRuntime {
  vars: Record<string, unknown>;
  scope(): Record<string, unknown>;
  draw?(pc: number, instruction: Extract<Instruction, { op: 'adaptive' }>): boolean;
}

export function settle(
  program: Program,
  pc: number,
  detectLoop = false,
  runtime?: FlowRuntime,
): number {
  for (let hops = 0; pc >= 0 && pc < program.code.length; hops++) {
    const ins = program.code[pc];
    if (ins.op === 'ask') return pc;
    if (ins.op === 'adaptive') {
      if (!runtime || runtime.draw?.(pc, ins)) return pc;
      pc++;
    } else if (ins.op === 'end') return DONE;
    else if (ins.op === 'jump') pc = ins.to;
    else if (ins.op === 'set') {
      if (runtime)
        for (const [key, value] of Object.entries(ins.assign))
          runtime.vars[key] = evaluate(value, runtime.scope());
      pc++;
    } else pc = runtime && !evaluate(ins.when, runtime.scope()) ? ins.else : pc + 1;
    if (hops > program.code.length * 2) return detectLoop ? LOOP : DONE;
  }
  return DONE;
}

export const start = (program: Program, runtime?: FlowRuntime): number =>
  settle(program, 0, false, runtime);

export function advance(program: Program, pc: number, key?: string, runtime?: FlowRuntime): number {
  const ins = program.code[pc];
  if (ins?.op === 'adaptive') return settle(program, pc, false, runtime);
  if (ins?.op !== 'ask') return DONE;
  if (!ins.branches) return settle(program, pc + 1, false, runtime);
  return settle(program, key !== undefined ? ins.branches[key] : ins.exit, false, runtime);
}

const COMPARATOR = /^\s*(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)\s*$/;
const RANGE = /^\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*$/;

/**
 * Pick the branch for an answer. Keys are tried in this order:
 * 1. the answer itself (option id / text, case-insensitive; any selected option for multi-select),
 * 2. numeric conditions for number answers: ">=9", "<5", "=3", "1..6",
 * 3. the grading outcome: "correct", "incorrect", "partial", "pending", "timeout", "skipped",
 * 4. "default" or "*".
 * No match leaves the path and continues with the next node of the parent level.
 */
export function matchBranch(
  keys: string[],
  response: unknown,
  result: GradeResult,
): string | undefined {
  const values = (Array.isArray(response) ? response : [response])
    .filter((v) => ['string', 'number', 'boolean'].includes(typeof v))
    .map((v) => String(v).trim().toLowerCase());
  const exact = keys.find((k) => values.includes(k.trim().toLowerCase()));
  if (exact !== undefined) return exact;

  if (typeof response === 'number') {
    const n = response;
    const numeric = keys.find((k) => {
      const c = COMPARATOR.exec(k);
      if (c) {
        const v = Number(c[2]);
        return { '>=': n >= v, '<=': n <= v, '>': n > v, '<': n < v, '=': n === v }[c[1]];
      }
      const r = RANGE.exec(k);
      return !!r && n >= Number(r[1]) && n <= Number(r[2]);
    });
    if (numeric !== undefined) return numeric;
  }

  const wrong = ['incorrect', 'partial', 'timeout', 'skipped'].includes(result.outcome);
  const outcome =
    keys.find((k) => k === result.outcome) ?? keys.find((k) => k === 'incorrect' && wrong);
  return outcome ?? keys.find((k) => k === 'default' || k === '*');
}
