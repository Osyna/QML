import { QuestionType } from '../model';
import { invalidResponse } from '../errors';
import { findChoice, optionId, QuestionTypeHandler, requireString } from './handler';
import { parseText } from './text';

const NO_ISSUES = () => [];
const NOT_GRADED = { gradable: () => false, grade: () => ({ ratio: 0 }) };

/** Information screen: nothing to answer, nothing to score. */
export const statementHandler: QuestionTypeHandler<null> = {
  type: QuestionType.Statement,
  description: 'Informational step (instructions, section intro); any response acknowledges it',
  response: 'anything (ignored)',
  validate: NO_ISSUES,
  parse: () => null,
  ...NOT_GRADED,
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const emailHandler: QuestionTypeHandler<string> = {
  type: QuestionType.Email,
  description: 'E-mail address, format-validated',
  response: 'string (e-mail address)',
  validate: NO_ISSUES,
  parse(q, raw) {
    const email = parseText(q, raw);
    if (!EMAIL.test(email)) throw invalidResponse('response must be a valid e-mail address');
    return email.toLowerCase();
  },
  ...NOT_GRADED,
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

export const dateHandler: QuestionTypeHandler<string> = {
  type: QuestionType.Date,
  description: 'Calendar date; graded against reference dates when given',
  response: 'ISO 8601 date string (YYYY-MM-DD)',
  validate: NO_ISSUES,
  parse(_q, raw) {
    const value = requireString(raw).trim();
    if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(value)))
      throw invalidResponse('response must be an ISO date (YYYY-MM-DD)');
    return value.slice(0, 10);
  },
  gradable: (q) => (q.content.answers ?? []).length > 0,
  grade: (q, date) => ({
    ratio: q.content.answers.some(
      (a) => a.isCorrect !== false && a.answerText.slice(0, 10) === date,
    )
      ? 1
      : 0,
  }),
  solution: (q) => q.content.answers?.[0]?.answerText,
};

export interface FileRef {
  url: string;
  name?: string;
  size?: number;
  type?: string;
}

export const fileUploadHandler: QuestionTypeHandler<FileRef> = {
  type: QuestionType.FileUpload,
  description: 'Reference to a file uploaded to your storage (S3, GCS, CDN...)',
  response: 'URL string or {url, name?, size?, type?}',
  validate: NO_ISSUES,
  parse(_q, raw) {
    const ref = typeof raw === 'string' ? { url: raw } : (raw as FileRef);
    try {
      if (!['http:', 'https:'].includes(new URL(ref?.url).protocol)) throw new Error();
    } catch {
      throw invalidResponse('response must reference an http(s) URL');
    }
    return { url: ref.url, name: ref.name, size: ref.size, type: ref.type };
  },
  ...NOT_GRADED,
};

/** Demographic data: a free scalar, or one of the listed options when `content.answers` is set. */
export const demographicHandler: QuestionTypeHandler<string | number | boolean> = {
  type: QuestionType.Demographic,
  description: 'Profile data (age, country, role...); free value or one of the listed options',
  response: 'string, number or boolean; an option id when options are listed',
  validate: NO_ISSUES,
  parse(q, raw) {
    const options = q.content.answers ?? [];
    if (options.length) {
      const choice = findChoice(options, requireString(raw, 'option'));
      if (!choice) throw invalidResponse(`unknown option "${String(raw)}"`);
      return optionId(choice);
    }
    if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
    return parseText(q, raw);
  },
  present: (q) =>
    q.content.answers?.length
      ? { options: q.content.answers.map((c) => ({ id: optionId(c), text: c.answerText })) }
      : {},
  ...NOT_GRADED,
};
