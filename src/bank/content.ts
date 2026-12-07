import { createHash } from 'crypto';
import { QuestionDefinition } from '../core';

export const normalize = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');

export function contentParts(question: QuestionDefinition): string[] {
  return [
    question.type,
    question.content?.text ?? '',
    ...(question.content?.answers ?? []).map((a) => a.answerText ?? ''),
  ].map(normalize);
}

export function contentHash(question: QuestionDefinition): string {
  return createHash('sha256')
    .update(JSON.stringify(contentParts(question)))
    .digest('hex');
}

export function searchText(question: QuestionDefinition & { tags?: string[] }): string {
  return [
    ...contentParts(question),
    ...[...(question.content.tags ?? []), ...(question.tags ?? [])].map(
      (tag) => `|${normalize(tag)}|`,
    ),
  ].join(' ');
}
