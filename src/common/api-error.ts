import { HttpException, HttpStatus } from '@nestjs/common';

/** Adapter-level failure with the same `{statusCode, code, message}` shape as engine errors. */
export const apiError = (statusCode: HttpStatus, code: string, message: string): HttpException =>
  new HttpException({ statusCode, code, message }, statusCode);
