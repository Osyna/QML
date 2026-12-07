import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { JsonLogger } from './common/logger';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: process.env.LOG_FORMAT === 'json' ? new JsonLogger() : undefined,
  });
  configureApp(app);
  const port = process.env.PORT || 3000;
  await app.listen(port);
  console.log(`QML API listening on http://localhost:${port} (docs: /docs, health: /health)`);
}
bootstrap();
