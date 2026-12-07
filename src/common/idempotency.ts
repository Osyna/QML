import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
  OnApplicationShutdown,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { Request, Response } from 'express';
import { from, Observable } from 'rxjs';
import { catchError, mergeMap } from 'rxjs/operators';
import { LessThan, Repository } from 'typeorm';
import { IdempotencyRecord } from './idempotency-record.entity';
import { apiError } from './api-error';

const TTL_MS = 24 * 3_600_000;

/**
 * Safe client retries: a POST repeated with the same `Idempotency-Key` returns the first
 * response instead of creating a second session or submission. Keys live 24 hours.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor, OnApplicationShutdown {
  private readonly cleaner = setInterval(
    () => void this.records.delete({ createdAt: LessThan(new Date(Date.now() - TTL_MS)) }),
    3_600_000,
  ).unref();

  constructor(
    @InjectRepository(IdempotencyRecord) private readonly records: Repository<IdempotencyRecord>,
    private readonly reflector: Reflector,
  ) {}

  onApplicationShutdown(): void {
    clearInterval(this.cleaner);
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const key = req.headers['idempotency-key'];
    if (req.method !== 'POST' || typeof key !== 'string' || !key) return next.handle();
    if (key.length > 255)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_IDEMPOTENCY_KEY',
        'Idempotency-Key is too long',
      );
    const res = context.switchToHttp().getResponse<Response>();
    const where = { key, method: req.method, path: req.path.slice(0, 255) };
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          req.body,
          req.headers['x-api-key'] ?? '',
          req.headers['x-session-token'] ?? '',
        ]),
      )
      .digest('hex');

    return from(
      this.records.insert({ ...where, fingerprint }).then(
        () => true,
        () => false, // unique violation: this key was already used
      ),
    ).pipe(
      mergeMap((fresh) => {
        if (fresh)
          return next.handle().pipe(
            mergeMap(async (body) => {
              const statusCode =
                this.reflector.get<number>(HTTP_CODE_METADATA, context.getHandler()) ?? 201;
              await this.records.update(where, { statusCode, response: body ?? null });
              return body;
            }),
            catchError(async (e) => {
              await this.records.delete(where); // failed requests may be retried with the same key
              throw e;
            }),
          );
        return from(this.replay(where, fingerprint, res));
      }),
    );
  }

  private async replay(where: Partial<IdempotencyRecord>, fingerprint: string, res: Response) {
    const record = await this.records.findOneBy(where);
    if (!record) throw apiError(HttpStatus.CONFLICT, 'IDEMPOTENCY_RETRY', 'Retry the request');
    if (record.fingerprint !== fingerprint)
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'IDEMPOTENCY_MISMATCH',
        'Idempotency-Key was already used with a different request',
      );
    if (record.statusCode == null)
      throw apiError(
        HttpStatus.CONFLICT,
        'IDEMPOTENCY_IN_PROGRESS',
        'The original request is still running',
      );
    res.setHeader('idempotent-replayed', 'true');
    return record.response;
  }
}
