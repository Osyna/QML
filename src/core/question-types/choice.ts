import { Choice, QuestionDefinition, QuestionType } from '../model';
import { invalidResponse } from '../errors';
import { clamp01, normalize, shuffle } from '../util';
import { findChoice, issue, optionId, QuestionTypeHandler, requireString } from './handler';

const YES_NO = ['Yes', 'No'];

/** Yes-No questions get Yes/No options even when only the correct answer is listed. */
export function choicesOf(q: QuestionDefinition): Choice[] {
  const answers = q.content.answers ?? [];
  if (q.type !== QuestionType.YesNo || answers.length >= 2) return answers;
  return YES_NO.map(
    (text) =>
      answers.find((a) => normalize(a.answerText) === normalize(text)) ?? { answerText: text },
  );
}

const credit = (c: Choice): number => c.score ?? (c.isCorrect ? 1 : 0);

/** MCQ (single or multiple), Yes-No, Dropdown, Picture-Choice, Likert. */
export const choiceHandler = (
  type: QuestionType,
  description: string,
): QuestionTypeHandler<string[]> => ({
  type,
  description,
  response: 'option id (string), or an array of option ids when content.multiple is true',
  validate(q) {
    const choices = choicesOf(q);
    const issues = [];
    if (choices.length < 2)
      issues.push(issue('content.answers', 'at least 2 options are required'));
    const ids = choices.map(optionId);
    if (new Set(ids).size !== ids.length)
      issues.push(issue('content.answers', 'option ids must be unique'));
    choices.forEach((c, i) => {
      if (c.score !== undefined && (c.score < 0 || c.score > 1))
        issues.push(issue(`content.answers[${i}].score`, 'score must be within [0, 1]'));
    });
    return issues;
  },
  parse(q, raw) {
    const choices = choicesOf(q);
    const values = Array.isArray(raw) ? raw : [raw];
    if (!q.content.multiple && values.length !== 1)
      throw invalidResponse('exactly one option must be selected');
    if (values.length === 0) throw invalidResponse('select at least one option');
    const ids = values.map((v) => {
      const choice = findChoice(choices, requireString(v, 'option'));
      if (!choice) throw invalidResponse(`unknown option "${String(v)}"`);
      return optionId(choice);
    });
    return [...new Set(ids)];
  },
  gradable: (q) => choicesOf(q).some((c) => c.isCorrect !== undefined || c.score !== undefined),
  grade(q, selected) {
    const choices = choicesOf(q);
    const picked = choices.filter((c) => selected.includes(optionId(c)));
    if (!q.content.multiple) return { ratio: credit(picked[0]) };
    if (choices.some((c) => c.score !== undefined))
      return { ratio: clamp01(picked.reduce((s, c) => s + credit(c), 0)) };
    const correct = choices.filter((c) => c.isCorrect).length;
    const hits = picked.filter((c) => c.isCorrect).length;
    const wrong = picked.length - hits;
    return {
      ratio: correct ? clamp01((hits - wrong) / correct) : 0,
      details: { hits, wrong, correct },
    };
  },
  present(q, rng) {
    const options = choicesOf(q).map((c) => ({
      id: optionId(c),
      text: c.answerText,
      media: c.media,
    }));
    return {
      options: q.content.shuffle ? shuffle(options, rng) : options,
      multiple: !!q.content.multiple,
    };
  },
  solution: (q) =>
    choicesOf(q)
      .filter((c) => credit(c) > 0)
      .map(optionId),
});
