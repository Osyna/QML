import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { message, QmlError, QmlErrorCode } from '../core';

const STATUS: Record<QmlErrorCode, HttpStatus> = {
  INVALID_DEFINITION: HttpStatus.BAD_REQUEST,
  INVALID_RESPONSE: HttpStatus.BAD_REQUEST,
  UNKNOWN_TYPE: HttpStatus.BAD_REQUEST,
  SESSION_CLOSED: HttpStatus.CONFLICT,
  SESSION_EXPIRED: HttpStatus.CONFLICT,
  STEP_MISMATCH: HttpStatus.CONFLICT,
  NO_HINT: HttpStatus.NOT_FOUND,
};

/** Engine errors become stable, machine-readable HTTP errors: `{statusCode, code, message, issues}`. */
@Catch(QmlError, HttpException)
export class QmlExceptionFilter implements ExceptionFilter {
  catch(error: QmlError | HttpException, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const locale = http.getRequest<Request>().headers['accept-language']?.split(',')[0]?.trim();
    if (error instanceof QmlError) {
      const statusCode = STATUS[error.code];
      const translated = message(`error.${error.code}`, locale);
      http
        .getResponse<Response>()
        .status(statusCode)
        .json({
          statusCode,
          code: error.code,
          message: !locale || translated === `error.${error.code}` ? error.message : translated,
          issues: error.issues,
        });
      return;
    }
    const status = error.getStatus();
    const body = error.getResponse();
    if (typeof body !== 'object' || !('code' in body) || typeof body.code !== 'string') {
      http
        .getResponse<Response>()
        .status(status)
        .json(typeof body === 'string' ? { statusCode: status, message: body } : body);
      return;
    }
    const translated = message(`error.${body.code}`, locale);
    http
      .getResponse<Response>()
      .status(status)
      .json({
        ...body,
        message:
          !locale || translated === `error.${body.code}`
            ? 'message' in body
              ? body.message
              : error.message
            : translated,
      });
  }
}
