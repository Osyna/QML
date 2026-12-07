import { ConsoleLogger, Logger, LogLevel } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { requestContext } from './request-context';

/** One JSON object per line, tagged with the request id and tenant (LOG_FORMAT=json). */
export class JsonLogger extends ConsoleLogger {
  protected printMessages(
    messages: unknown[],
    context = '',
    level: LogLevel = 'log',
    stream: 'stdout' | 'stderr' = 'stdout',
  ): void {
    const ctx = requestContext();
    for (const message of messages) {
      const fields =
        message && typeof message === 'object' ? message : { msg: String(message ?? '') };
      process[stream].write(
        `${JSON.stringify({
          time: new Date().toISOString(),
          level,
          context: context || undefined,
          requestId: ctx?.requestId,
          tenantId: ctx?.role ? ctx.tenantId : undefined,
          ...fields,
        })}\n`,
      );
    }
  }

  protected printStackTrace(stack: string): void {
    if (stack) this.printMessages([{ stack }], '', 'error', 'stderr');
  }
}

const http = new Logger('HTTP');

/** Access log: method, route, status and duration of every request. */
export function accessLogMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  res.on('finish', () =>
    http.log({
      msg: 'request',
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      ms: Number(process.hrtime.bigint() - start) / 1e6,
    }),
  );
  next();
}
