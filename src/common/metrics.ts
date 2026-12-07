import { Controller, Get, Header, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';
import { isStaff, Public } from './api-key.guard';

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const httpDuration = new Histogram({
  name: 'qml_http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['method', 'route', 'status'],
  registers: [registry],
});
export const gradeDuration = new Histogram({
  name: 'qml_grade_duration_seconds',
  help: 'Time to grade one response',
  labelNames: ['type', 'outcome'],
  registers: [registry],
});
export const aiFailures = new Counter({
  name: 'qml_ai_failures_total',
  help: 'AI evaluator calls that failed or were short-circuited',
  labelNames: ['reason'],
  registers: [registry],
});
export const deliveries = new Counter({
  name: 'qml_outbox_deliveries_total',
  help: 'Outbound deliveries (webhook, xAPI, LTI) by result',
  labelNames: ['target', 'result'],
  registers: [registry],
});
export const sessionsClosed = new Counter({
  name: 'qml_sessions_closed_total',
  help: 'Sessions that completed or expired',
  labelNames: ['status'],
  registers: [registry],
});

export function httpMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const end = httpDuration.startTimer({ method: req.method });
  res.on('finish', () =>
    // Route pattern, not the raw URL, keeps label cardinality bounded.
    end({ route: req.route?.path ?? 'unmatched', status: res.statusCode }),
  );
  next();
}

@ApiExcludeController()
@Controller('metrics')
export class MetricsController {
  /** Prometheus scrape endpoint: any API key, or open when METRICS_PUBLIC=true. */
  @Public()
  @Get()
  @Header('content-type', registry.contentType)
  metrics(): Promise<string> {
    if (process.env.METRICS_PUBLIC !== 'true' && !isStaff())
      throw new UnauthorizedException('Missing x-api-key header');
    return registry.metrics();
  }
}
