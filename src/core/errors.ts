import { Issue } from './model';

export type QmlErrorCode =
  | 'INVALID_DEFINITION'
  | 'INVALID_RESPONSE'
  | 'UNKNOWN_TYPE'
  | 'SESSION_CLOSED'
  | 'SESSION_EXPIRED'
  | 'STEP_MISMATCH'
  | 'NO_HINT';

/** Every engine failure is a QmlError: adapters map `code` to their transport (HTTP 400/409...). */
export class QmlError extends Error {
  constructor(
    readonly code: QmlErrorCode,
    message: string,
    readonly issues: Issue[] = [],
  ) {
    super(message);
    this.name = 'QmlError';
  }
}

export const invalidResponse = (message: string): QmlError =>
  new QmlError('INVALID_RESPONSE', message);
