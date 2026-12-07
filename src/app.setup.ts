import { join } from 'path';
import { json, raw, RequestHandler, text } from 'express';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { accessLogMiddleware } from './common/logger';
import { httpMetricsMiddleware } from './common/metrics';
import { QmlExceptionFilter } from './common/qml-exception.filter';
import { requestContextMiddleware } from './common/request-context';
import { QML_VERSION } from './core';

/** The OpenAPI document served at /openapi.json and written by `npm run openapi`. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('QML API')
      .setDescription('Questionnaires, surveys and exams: authoring, delivery, grading.')
      .setVersion(QML_VERSION)
      .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'apiKey')
      .addApiKey({ type: 'apiKey', name: 'x-session-token', in: 'header' }, 'sessionToken')
      .addSecurityRequirements('apiKey')
      .build(),
  );
  // The swagger plugin emits a bare `{type: 'object'}` for free-form JSON and string unions;
  // generated clients read that as an empty object, so widen it to "any JSON value".
  for (const schema of Object.values(document.components?.schemas ?? {}) as SchemaObject[])
    for (const property of Object.values(schema.properties ?? {}) as SchemaObject[]) {
      const target = property.type === 'array' ? (property.items as SchemaObject) : property;
      if (target?.type === 'object' && !target.properties && !target.additionalProperties)
        delete target.type;
    }
  return document;
}

/** HTTP behaviour shared by the server and the e2e tests. */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  app.enableCors({
    origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true,
    exposedHeaders: ['x-request-id', 'x-qml-skipped', 'idempotent-replayed'],
  });
  const limit = process.env.BODY_LIMIT || '5mb';
  // Imported QML documents can be large; GIFT/CSV arrive as text, QTI packages as zip.
  // Signed media uploads stream their raw body to storage, so no parser may consume it;
  // `_body` also makes Nest's own default json/urlencoded parsers skip the request.
  const unlessMedia =
    (parser: RequestHandler): RequestHandler =>
    (req, res, next) => {
      if (!req.path.startsWith('/media/local/')) return parser(req, res, next);
      (req as { _body?: boolean })._body = true;
      next();
    };
  app.use(unlessMedia(json({ limit })));
  app.use(unlessMedia(text({ limit, type: ['text/plain', 'text/csv'] })));
  app.use(unlessMedia(raw({ limit, type: ['application/zip', 'application/octet-stream'] })));
  // Respondent player (web component + standalone page) under /player.
  app.useStaticAssets(join(__dirname, '..', 'public'));
  app.use(requestContextMiddleware);
  app.use(httpMetricsMiddleware);
  if (process.env.LOG_REQUESTS !== 'false' && process.env.NODE_ENV !== 'test')
    app.use(accessLogMiddleware);
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new QmlExceptionFilter());
  app.enableShutdownHooks();

  const openapi = createOpenApiDocument(app);
  SwaggerModule.setup('docs', app, openapi, { jsonDocumentUrl: 'openapi.json' });
  return app;
}
