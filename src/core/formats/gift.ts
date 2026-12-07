import { QmlDocument, QML_VERSION } from '../document';
import { CheckMethod, PathNodeType, QuestionDefinition, QuestionRef } from '../model';

export interface SkippedQuestion {
  key: QuestionRef;
  type: string;
  reason: string;
}
const escape = (s: string) => s.replace(/[\\~=\\#{}:]/g, '\\$&');
const unescape = (s: string) => s.replace(/\\([\\~=\#{}:])/g, '$1');

export function toGift(doc: QmlDocument): { text: string; skipped: SkippedQuestion[] } {
  const skipped: SkippedQuestion[] = [];
  const blocks: string[] = [];
  let category = '';
  for (const q of doc.questions) {
    const answers = q.content.answers ?? [];
    let body: string | undefined;
    switch (q.type) {
      case 'MCQ':
      case 'Dropdown': {
        const count = answers.filter((a) => a.isCorrect).length;
        body = answers
          .map(
            (a) =>
              `${a.isCorrect ? (count > 1 ? `~%${100 / count}%` : '=') : '~'}${escape(a.answerText)}`,
          )
          .join(' ');
        break;
      }
      case 'Yes-No':
        body = /^(yes|true)$/i.test(answers.find((a) => a.isCorrect)?.answerText ?? '') ? 'T' : 'F';
        break;
      case 'Free-Text':
        body =
          q.check?.method === CheckMethod.Manual
            ? ''
            : answers.map((a) => `=${escape(a.answerText)}`).join(' ');
        break;
      case 'Numeric':
        body = q.content.range
          ? `#${q.content.range.min}..${q.content.range.max}`
          : `#${answers[0]?.answerText ?? '0'}:${q.check?.tolerance ?? 0}`;
        break;
      case 'Matching':
        body = (q.content.pairs ?? [])
          .map((p) => `=${escape(p.left)} -> ${escape(p.right)}`)
          .join(' ');
        break;
      case 'Statement':
        break;
      default:
        skipped.push({ key: q.key, type: q.type, reason: 'Unsupported question type' });
        continue;
    }
    if (q.category && q.category !== category) {
      category = q.category;
      blocks.push(`$CATEGORY: ${category}`);
    }
    const feedback = q.content.feedback?.correct ? `#${escape(q.content.feedback.correct)}` : '';
    blocks.push(
      `${q.points === undefined ? '' : `// QML points: ${q.points}\n`}::${escape(String(q.key))}::${escape(q.content.text)}${body === undefined ? '' : ` {${body}${feedback}}`}`,
    );
  }
  return { text: blocks.join('\n\n'), skipped };
}

export function fromGift(text: string, options: { name?: string } = {}): QmlDocument {
  const questions: QmlDocument['questions'] = [];
  let category: string | undefined;
  const source = text;
  for (const rawBlock of source
    .split(/\r?\n\s*\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const pointsMatch = rawBlock.match(/^\/\/ QML points: ([\d.eE+-]+)\s*$/m);
    const block = rawBlock.replace(/^[ \t]*\/\/.*$/gm, '').trim();
    if (!block) continue;
    if (block.startsWith('$CATEGORY:')) {
      category = block.slice(10).trim();
      continue;
    }
    let input = block;
    let key = String(questions.length + 1);
    const title = input.match(/^::((?:\\.|[^:])*)::/);
    if (title) {
      key = unescape(title[1]);
      input = input.slice(title[0].length);
    }
    const open = input.search(/(?<!\\)\{/);
    const close = input.search(/(?<!\\)\}/);
    const prompt = unescape((open < 0 ? input : input.slice(0, open)).trim());
    const content: QuestionDefinition['content'] = { text: prompt };
    let type = 'Statement';
    let check: QuestionDefinition['check'];
    if (open >= 0 && close > open) {
      let body = input.slice(open + 1, close).trim();
      if (!body) {
        type = 'Free-Text';
        check = { method: CheckMethod.Manual };
      } else if (/^(T|F|TRUE|FALSE)(?:\s*#|$)/i.test(body)) {
        type = 'Yes-No';
        const yes = /^(T|TRUE)(?:\s*#|$)/i.test(body);
        content.answers = [
          { answerText: 'Yes', isCorrect: yes },
          { answerText: 'No', isCorrect: !yes },
        ];
      } else if (body[0] === '#') {
        type = 'Numeric';
        body = body.slice(1).trim();
        const range = body.match(/^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)/);
        if (range) {
          const min = Number(range[1]);
          const max = Number(range[2]);
          content.answers = [{ answerText: String((min + max) / 2) }];
          check = { tolerance: (max - min) / 2 };
        } else {
          const [value, tolerance] = body.split(':');
          content.answers = [{ answerText: value.trim() }];
          check = { tolerance: Number(tolerance ?? 0) };
        }
      } else {
        const parts = body.match(/(?:=|~)(?:\\.|[^=~])*/g) ?? [];
        const values = parts.map((part) => {
          const s = part.trim();
          const marker = s[0];
          const raw = s.slice(1).replace(/^%[-\d.]+%/, '');
          const split = raw.search(/(?<!\\)#/);
          return {
            marker,
            value: unescape((split < 0 ? raw : raw.slice(0, split)).trim()),
            feedback: split < 0 ? undefined : unescape(raw.slice(split + 1).trim()),
          };
        });
        if (values.some((v) => v.value.includes(' -> '))) {
          type = 'Matching';
          content.pairs = values.map((v) => {
            const [left, right] = v.value.split(' -> ');
            return { left, right };
          });
        } else if (values.some((v) => v.marker === '~')) {
          type = 'MCQ';
          content.answers = values.map((v) => ({
            answerText: v.value,
            isCorrect: v.marker === '=' || /~%[1-9]/.test(parts[values.indexOf(v)]),
          }));
          content.multiple = content.answers.filter((a) => a.isCorrect).length > 1;
        } else {
          type = 'Free-Text';
          check = { method: CheckMethod.Exact };
          content.answers = values.map((v) => ({ answerText: v.value, isCorrect: true }));
        }
        const correct = values.find((v) => v.feedback)?.feedback;
        if (correct) content.feedback = { correct };
      }
    }
    questions.push({
      key,
      type,
      content,
      check,
      category,
      points: pointsMatch ? Number(pointsMatch[1]) : undefined,
    });
  }
  return {
    qml: QML_VERSION,
    questionnaire: {
      name: options.name ?? 'Imported GIFT',
      type: 'Questionnaire',
      pool: questions.map((q) => ({ type: PathNodeType.Question, question: q.key })),
    },
    questions,
  };
}
