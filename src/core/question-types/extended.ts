import { compileExpression } from '../expr';
import { invalidResponse } from '../errors';
import { AICheckType, CheckMethod, QuestionType } from '../model';
import { createRng } from '../util';
import { issue, QuestionTypeHandler } from './handler';

export const mathHandler: QuestionTypeHandler<string> = {
  type: QuestionType.Math,
  description: 'Mathematical expression equivalence',
  response: 'Mathematical expression',
  validate: (q) => {
    try {
      if (!q.content.answers?.length)
        return [issue('content.answers', 'reference expression required')];
      q.content.answers.forEach((a) => compileExpression(a.answerText, { math: true }));
      return [];
    } catch {
      return [issue('content.answers', 'invalid reference expression')];
    }
  },
  parse: (_q, raw) => {
    if (typeof raw !== 'string' && typeof raw !== 'number')
      throw invalidResponse('expression must be a string or number');
    const text = String(raw);
    try {
      compileExpression(text, { math: true });
    } catch {
      throw invalidResponse('invalid expression');
    }
    return text;
  },
  gradable: (q) => !!q.content.answers?.length,
  grade: (q, response) => {
    const actual = compileExpression(response, { math: true });
    const names = new Set(
      (response + ' ' + (q.content.answers ?? []).map((a) => a.answerText).join(' ')).match(
        /[A-Za-z_][\w]*/g,
      ) ?? [],
    );
    for (const name of [
      'abs',
      'min',
      'max',
      'round',
      'floor',
      'ceil',
      'sqrt',
      'sin',
      'cos',
      'tan',
      'log',
      'exp',
      'pi',
      'e',
      'true',
      'false',
    ])
      names.delete(name);
    const tolerance = q.check?.tolerance ?? 1e-6;
    const equal = (reference: string) => {
      const expected = compileExpression(reference, { math: true });
      const rng = createRng(0x125981);
      let valid = 0;
      for (let i = 0; i < 40 && valid < 20; i++) {
        const scope = Object.fromEntries([...names].map((name) => [name, rng() * 20 - 10]));
        const a = actual(scope);
        const b = expected(scope);
        if (
          typeof a !== 'number' ||
          typeof b !== 'number' ||
          !Number.isFinite(a) ||
          !Number.isFinite(b)
        )
          continue;
        valid++;
        if (Math.abs(a - b) > tolerance * Math.max(1, Math.abs(a), Math.abs(b))) return false;
      }
      return valid >= 20;
    };
    return {
      ratio: (q.content.answers ?? []).some((a) => a.isCorrect !== false && equal(a.answerText))
        ? 1
        : 0,
    };
  },
};

export const codeHandler: QuestionTypeHandler<string> = {
  type: QuestionType.Code,
  description: 'Source code evaluated against tests',
  response: 'Source code string',
  validate: (q) =>
    !q.content.language || !q.content.tests?.length
      ? [issue('content', 'language and tests are required')]
      : q.content.tests.some((t) => t.points !== undefined && !(t.points > 0))
        ? [issue('content.tests', 'test points must be positive')]
        : [],
  parse: (_q, raw) => {
    if (
      typeof raw !== 'string' ||
      raw.length > 65536 ||
      new TextEncoder().encode(raw).length > 65536
    )
      throw invalidResponse('source must be a string of at most 64 KiB');
    return raw;
  },
  gradable: () => true,
  grade: async (q, source, ctx) => {
    if (!ctx.codeRunner) return { ratio: 0, pending: true };
    try {
      const tests = q.content.tests ?? [];
      const result = await ctx.codeRunner.run({ language: q.content.language, source, tests });
      const total = tests.reduce((sum, test) => sum + (test.points ?? 1), 0);
      const passed = tests.reduce(
        (sum, test, i) => sum + (result.results[i]?.passed ? (test.points ?? 1) : 0),
        0,
      );
      return { ratio: total ? passed / total : 0 };
    } catch {
      return { ratio: 0, pending: true };
    }
  },
  present: (q) => ({
    language: q.content.language,
    starter: q.content.starter,
    tests: q.content.tests?.filter((t) => !t.hidden),
  }),
};

type Media = { url: string; mimeType?: string; transcript?: string; durationSeconds?: number };
export const mediaHandler: QuestionTypeHandler<Media> = {
  type: QuestionType.MediaResponse,
  description: 'Audio, video or image response',
  response: 'Media URL and optional transcript',
  validate: () => [],
  parse: (q, raw) => {
    if (!raw || typeof raw !== 'object') throw invalidResponse('media response must be an object');
    const media = raw as Media;
    try {
      if (!['http:', 'https:'].includes(new URL(media.url).protocol)) throw new Error();
    } catch {
      throw invalidResponse('media URL must use http or https');
    }
    if (
      media.mimeType !== undefined &&
      (typeof media.mimeType !== 'string' ||
        (q.content.accept?.length &&
          !q.content.accept.some((prefix) => media.mimeType.startsWith(prefix))))
    )
      throw invalidResponse('media type is not accepted');
    if (media.transcript !== undefined && typeof media.transcript !== 'string')
      throw invalidResponse('transcript must be a string');
    if (
      media.durationSeconds !== undefined &&
      (typeof media.durationSeconds !== 'number' ||
        !Number.isFinite(media.durationSeconds) ||
        media.durationSeconds < 0 ||
        (q.content.maxDuration !== undefined && media.durationSeconds > q.content.maxDuration))
    )
      throw invalidResponse('invalid media duration');
    return media;
  },
  gradable: (q) => q.check?.method === CheckMethod.AI || q.check?.method === CheckMethod.Manual,
  grade: async (q, media, ctx) => {
    if (q.check?.method !== CheckMethod.AI || !ctx.evaluator) return { ratio: 0, pending: true };
    try {
      const transcript =
        media.transcript ||
        (await ctx.transcriber?.transcribe({ url: media.url, mimeType: media.mimeType }));
      if (!transcript) return { ratio: 0, pending: true };
      const result = await ctx.evaluator.evaluate({
        question: q,
        answer: transcript,
        checkType: q.check.checkType ?? AICheckType.Meaning,
        rubric: q.check.rubric,
      });
      const total = q.check.rubric?.reduce((sum, c) => sum + c.points, 0) ?? 0;
      const ratio =
        result.criteria && total
          ? q.check.rubric.reduce(
              (sum, c) => sum + Math.max(0, Math.min(c.points, result.criteria[c.id] ?? 0)),
              0,
            ) / total
          : result.ratio;
      return {
        ratio,
        feedback: result.feedback,
        details: result.criteria ? { criteria: result.criteria } : undefined,
      };
    } catch {
      return { ratio: 0, pending: true };
    }
  },
};
