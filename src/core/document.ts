import { QmlEngine } from './engine';
import { checkFlow, compileFlow, expandFlow, Program } from './flow';
import { Issue, PathNode, PathNodeType, QuestionDefinition, QuestionRef } from './model';
import { issue } from './question-types';
import { createRng } from './util';

export const QML_VERSION = '1.0';

/**
 * Portable, self-contained questionnaire: questions, pools and flow in one JSON file.
 * Flow nodes and pools reference questions by `key` (any string or number).
 */
export interface QmlDocument {
  qml: string;
  questionnaire: Record<string, unknown> & { name: string; type: string; pool?: PathNode[] };
  questions: (QuestionDefinition & { key: QuestionRef })[];
  pools?: { key: number; name: string; questions: QuestionRef[]; [meta: string]: unknown }[];
}

/** Rewrite question and pool references of a flow (key -> id on import, id -> key on export). */
export function remapFlow(
  nodes: PathNode[],
  question: (ref: QuestionRef) => QuestionRef,
  pool: (ref: number) => number = (p) => p,
): PathNode[] {
  return (nodes ?? []).map((n) => ({
    ...n,
    ...(n.question !== undefined && { question: question(n.question) }),
    ...(n.pool !== undefined && { pool: pool(n.pool) }),
    ...(n.nodes && { nodes: remapFlow(n.nodes, question, pool) }),
    ...(n.then && {
      then: Array.isArray(n.then)
        ? remapFlow(n.then, question, pool)
        : remapFlow([n.then], question, pool)[0],
    }),
    ...(n.else && {
      else: Array.isArray(n.else)
        ? remapFlow(n.else, question, pool)
        : remapFlow([n.else], question, pool)[0],
    }),
    ...(n.answers && {
      answers: Object.fromEntries(
        Object.entries(n.answers).map(([k, b]) => [
          k,
          Array.isArray(b) ? remapFlow(b, question, pool) : remapFlow([b], question, pool)[0],
        ]),
      ),
    }),
  }));
}

/** Every question a flow references directly, in every branch and group (pools excluded). */
export function flowQuestionRefs(nodes: PathNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes ?? []) {
    if (n?.type === PathNodeType.Question || n?.type === PathNodeType.Path)
      out.add(String(n.question));
    flowQuestionRefs(n?.nodes, out);
    if (n?.then) flowQuestionRefs(Array.isArray(n.then) ? n.then : [n.then], out);
    if (n?.else) flowQuestionRefs(Array.isArray(n.else) ? n.else : [n.else], out);
    Object.values(n?.answers ?? {}).forEach((b) =>
      flowQuestionRefs(Array.isArray(b) ? b : [b], out),
    );
  }
  return out;
}

export function validateDocument(engine: QmlEngine, doc: QmlDocument): Issue[] {
  if (!doc?.questionnaire || !Array.isArray(doc.questions))
    return [issue('', 'a QML document needs "questionnaire" and "questions"')];
  const issues: Issue[] = [];
  const keys = new Set<string>();
  doc.questions.forEach((q, i) => {
    if (q.key === undefined || keys.has(String(q.key)))
      issues.push(issue(`questions[${i}].key`, 'unique key required'));
    keys.add(String(q.key));
    engine
      .validateQuestion(q)
      .forEach((x) => issues.push(issue(`questions[${i}].${x.path}`, x.message)));
  });
  const pools = Object.fromEntries((doc.pools ?? []).map((p) => [p.key, p.questions]));
  (doc.pools ?? []).forEach((p, i) =>
    p.questions.forEach((ref) => {
      if (!keys.has(String(ref)))
        issues.push(issue(`pools[${i}].questions`, `unknown question key "${ref}"`));
    }),
  );
  try {
    const flow = expandFlow(doc.questionnaire.pool ?? [], {
      rng: createRng(0),
      pools,
      drawAll: true,
    });
    checkFlow(flow).issues.forEach((x) => issues.push(issue(`questionnaire.${x.path}`, x.message)));
  } catch (e) {
    issues.push(issue('questionnaire.pool', (e as Error).message));
  }
  for (const ref of flowQuestionRefs(doc.questionnaire.pool))
    if (!keys.has(ref)) issues.push(issue('questionnaire.pool', `unknown question key "${ref}"`));
  return issues;
}

/** Compile a document for local execution (offline practice, previews, tests). */
export function prepareDocument(
  doc: QmlDocument,
  seed = 0,
): { program: Program; question: (ref: QuestionRef) => QuestionDefinition } {
  const pools = Object.fromEntries((doc.pools ?? []).map((p) => [p.key, p.questions]));
  const program = compileFlow(
    expandFlow(doc.questionnaire.pool ?? [], {
      rng: createRng(seed),
      pools,
      difficulties: Object.fromEntries(
        doc.questions.map((q) => [String(q.key), q.difficulty ?? 'medium']),
      ),
      irt: Object.fromEntries(
        doc.questions.filter((q) => q.irt).map((q) => [String(q.key), q.irt]),
      ),
    }),
  );
  const byKey = new Map(doc.questions.map((q) => [String(q.key), { ...q, id: q.key }]));
  return { program, question: (ref) => byKey.get(String(ref)) };
}
