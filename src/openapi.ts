import { writeFile } from 'fs/promises';
import { NestFactory } from '@nestjs/core';
import { createOpenApiDocument } from './app.setup';

async function main() {
  process.env.DB_TYPE = 'sqljs';
  process.env.DB_SYNCHRONIZE = 'true';
  process.env.DB_MIGRATIONS_RUN = 'false';
  const { AppModule } = await import('./app.module');
  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    await writeFile('openapi.json', JSON.stringify(createOpenApiDocument(app), null, 2));
  } finally {
    await app.close();
  }
}

void main();
