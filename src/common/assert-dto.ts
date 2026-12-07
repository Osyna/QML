import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Issue, QmlError } from '../core';

/** Validate a nested payload (e.g. inside an imported document) with the same rules as the REST DTOs. */
export function dtoIssues<T extends object>(
  cls: new () => T,
  value: unknown,
  path: string,
): Issue[] {
  const errors = validateSync(plainToInstance(cls, value ?? {}) as object, {
    whitelist: true,
    forbidNonWhitelisted: false,
  });
  return errors.flatMap((e) =>
    Object.values(e.constraints ?? {}).map((message) => ({
      path: `${path}.${e.property}`,
      message,
    })),
  );
}

export function throwIfIssues(issues: Issue[], message: string): void {
  if (issues.length) throw new QmlError('INVALID_DEFINITION', message, issues);
}
