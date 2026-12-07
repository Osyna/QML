import { evaluate } from './expr';
import { QmlError } from './errors';
import { QuestionDefinition, QuestionRef } from './model';
import { createRng } from './util';

export function localize(q: QuestionDefinition, locale?: string): QuestionDefinition {
  const translations = q.content.i18n;
  const translation = locale && (translations?.[locale] ?? translations?.[locale.split('-')[0]]);
  if (!translation) return q;
  const content = { ...q.content, ...translation };
  if (translation.answers)
    content.answers = (q.content.answers ?? []).map((answer, i) => ({
      ...answer,
      ...translation.answers[i],
      id: answer.id,
      isCorrect: answer.isCorrect,
    }));
  if (translation.hints)
    content.hints = (q.content.hints ?? []).map((hint, i) => ({
      ...hint,
      ...translation.hints[i],
    }));
  return { ...q, content };
}

export function variantSeed(sessionSeed: number, questionId: QuestionRef): number {
  let hash = sessionSeed | 0;
  for (const char of String(questionId)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash ^ (hash >>> 16)) & 0x7fffffff;
}

function renderContent(
  q: QuestionDefinition,
  render: (text: string) => string,
): QuestionDefinition {
  const transform = (
    content: Partial<QuestionDefinition['content']>,
  ): Partial<QuestionDefinition['content']> => ({
    ...content,
    ...(content.text !== undefined && { text: render(content.text) }),
    ...(content.answers && {
      answers: content.answers.map((a) => ({ ...a, answerText: render(a.answerText) })),
    }),
    ...(content.hints && {
      hints: content.hints.map((h) => ({ ...h, hintText: render(h.hintText) })),
    }),
    ...(content.feedback && {
      feedback: Object.fromEntries(
        Object.entries(content.feedback).map(([k, v]) => [k, render(v)]),
      ),
    }),
    ...(content.blanks && { blanks: content.blanks.map((b) => b.map(render)) }),
    ...(content.i18n && {
      i18n: Object.fromEntries(
        Object.entries(content.i18n).map(([key, value]) => [key, transform(value)]),
      ),
    }),
  });
  return { ...q, content: transform(q.content) as QuestionDefinition['content'] };
}

export function pipe(q: QuestionDefinition, scope: Record<string, unknown>): QuestionDefinition {
  return renderContent(q, (text) =>
    text.replace(/{{\s*(=)?\s*([^{}]+?)\s*}}/g, (original, expr: string, value: string) => {
      if (!expr && Object.prototype.hasOwnProperty.call(q.content.variables ?? {}, value.trim()))
        return original;
      if (
        expr &&
        (value.match(/[A-Za-z_]\w*/g) ?? []).some(
          (name) =>
            Object.prototype.hasOwnProperty.call(q.content.variables ?? {}, name) &&
            !Object.prototype.hasOwnProperty.call(scope.vars ?? {}, name) &&
            !Object.prototype.hasOwnProperty.call(scope, name),
        )
      )
        return original;
      let result: unknown;
      if (expr) result = evaluate(value, scope);
      else {
        result = value
          .trim()
          .split('.')
          .reduce<unknown>(
            (current, key) =>
              current != null &&
              typeof current === 'object' &&
              Object.prototype.hasOwnProperty.call(current, key)
                ? (current as Record<string, unknown>)[key]
                : undefined,
            scope,
          );
      }
      return Array.isArray(result) ? result.join(', ') : String(result ?? '');
    }),
  );
}

export function instantiate(q: QuestionDefinition, seed: number): QuestionDefinition {
  const definitions = q.content.variables;
  if (!definitions || !Object.keys(definitions).length) return q;
  const rng = createRng(seed);
  const vars: Record<string, unknown> = {};
  for (const [name, definition] of Object.entries(definitions)) {
    if (Array.isArray(definition)) {
      if (!definition.length) throw new QmlError('INVALID_DEFINITION', `Empty variable ${name}`);
      vars[name] = definition[Math.floor(rng() * definition.length)];
    } else {
      const step = definition.step ?? 1;
      if (
        !(step > 0) ||
        !Number.isFinite(definition.min) ||
        !Number.isFinite(definition.max) ||
        definition.max < definition.min
      )
        throw new QmlError('INVALID_DEFINITION', `Invalid variable ${name}`);
      vars[name] =
        definition.min +
        Math.floor(rng() * (Math.floor((definition.max - definition.min) / step) + 1)) * step;
    }
  }
  const render = (text: string): string =>
    text.replace(/{{\s*(=)?\s*([^{}]+?)\s*}}/g, (original, expr: string, value: string) => {
      if (!expr)
        return Object.prototype.hasOwnProperty.call(vars, value.trim())
          ? String(vars[value.trim()])
          : original;
      let missing = false;
      const tracked = new Proxy(vars, {
        get: (target, key) => {
          if (typeof key === 'string' && !Object.prototype.hasOwnProperty.call(target, key))
            missing = true;
          return target[key as string];
        },
      });
      const result = evaluate(
        value,
        new Proxy({ vars: tracked } as Record<string, unknown>, {
          get: (target, key) => {
            if (!(key in target)) missing = true;
            return target[key as string];
          },
        }),
      );
      return missing ? original : String(result ?? '');
    });
  return renderContent(q, render);
}
