import { QmlDocument, QML_VERSION } from '../document';
import { QmlError } from '../errors';
import { CheckConfig, PathNodeType } from '../model';

const columns = [
  'key',
  'type',
  'text',
  'options',
  'correct',
  'points',
  'category',
  'difficulty',
  'tags',
  'hints',
  'feedbackCorrect',
  'feedbackIncorrect',
  'check',
];
const quote = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function toCsv(doc: QmlDocument): string {
  const rows = doc.questions.map((q) => [
    String(q.key),
    q.type,
    q.content.text,
    (q.content.answers ?? []).map((a) => a.answerText).join('|'),
    (q.content.answers ?? [])
      .filter((a) => a.isCorrect || (q.type === 'Free-Text' && a.isCorrect !== false))
      .map((a) => a.answerText)
      .join('|'),
    q.points?.toString() ?? '',
    q.category ?? '',
    q.difficulty ?? '',
    (q.content.tags ?? []).join('|'),
    (q.content.hints ?? []).map((h) => h.hintText).join('|'),
    q.content.feedback?.correct ?? '',
    q.content.feedback?.incorrect ?? '',
    q.check ? JSON.stringify(q.check) : '',
  ]);
  return [columns, ...rows].map((row) => row.map(quote).join(',')).join('\r\n');
}

function parse(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else field += c;
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (c === ',' || c === '\n' || c === '\r') {
      row.push(field);
      field = '';
      closed = false;
      if (c !== ',') {
        rows.push(row);
        row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
    } else if (closed || c === '"')
      throw new QmlError('INVALID_DEFINITION', 'Invalid CSV', [
        { path: `row ${rows.length + 1}`, message: 'invalid quoting' },
      ]);
    else field += c;
  }
  if (quoted)
    throw new QmlError('INVALID_DEFINITION', 'Invalid CSV', [
      { path: `row ${rows.length + 1}`, message: 'unterminated quote' },
    ]);
  if (row.length || field || closed) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function fromCsv(text: string): QmlDocument {
  const rows = parse(text);
  const header = rows.shift() ?? [];
  if (columns.some((c) => !header.includes(c)))
    throw new QmlError('INVALID_DEFINITION', 'Invalid CSV header', [
      { path: 'row 1', message: 'missing columns' },
    ]);
  const questions = rows.map((row, i) => {
    const v = Object.fromEntries(header.map((h, j) => [h, row[j] ?? '']));
    const fail = (message: string): never => {
      throw new QmlError('INVALID_DEFINITION', 'Invalid CSV', [{ path: `row ${i + 2}`, message }]);
    };
    if (row.length !== header.length || !v.key || !v.type) fail('invalid row or missing key/type');
    let check: CheckConfig | undefined;
    try {
      check = v.check ? (JSON.parse(v.check) as CheckConfig) : undefined;
    } catch {
      fail('invalid check JSON');
    }
    const points = v.points ? Number(v.points) : undefined;
    if (points !== undefined && !Number.isFinite(points)) fail('invalid points');
    const correct = v.correct ? v.correct.split('|') : [];
    const answers = v.options
      ? v.options
          .split('|')
          .map((answerText) => ({ answerText, isCorrect: correct.includes(answerText) }))
      : [];
    return {
      key: v.key,
      type: v.type,
      points,
      category: v.category || undefined,
      difficulty: v.difficulty || undefined,
      check,
      content: {
        text: v.text,
        answers,
        tags: v.tags ? v.tags.split('|') : [],
        hints: v.hints ? v.hints.split('|').map((hintText) => ({ hintText })) : [],
        feedback: {
          correct: v.feedbackCorrect || undefined,
          incorrect: v.feedbackIncorrect || undefined,
        },
      },
    };
  });
  return {
    qml: QML_VERSION,
    questionnaire: {
      name: 'Imported CSV',
      type: 'Questionnaire',
      pool: questions.map((q) => ({ type: PathNodeType.Question, question: q.key })),
    },
    questions,
  };
}
