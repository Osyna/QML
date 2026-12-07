import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { ApiKeyGuard } from './common/api-key.guard';
import { CommonModule } from './common/common.module';
import { validateEnv } from './common/env.validation';
import { IdempotencyInterceptor } from './common/idempotency';
import { IdempotencyRecord } from './common/idempotency-record.entity';
import { MetricsController } from './common/metrics';
import { RedisThrottlerStorage } from './common/redis-throttler.storage';
import { IntegrationsModule } from './integrations/integrations.module';
import { QuestionModule } from './question/question.module';
import { AnswerModule } from './answer/answer.module';
import { TenantModule } from './tenant/tenant.module';
import { CertificatesModule } from './certificates/certificates.module';
import { AuthoringModule } from './authoring/authoring.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { InteropModule } from './interop/interop.module';
import { BankModule } from './bank/bank.module';
import { PracticeModule } from './practice/practice.module';
import { ReviewModule } from './review/review.module';
import { MediaModule } from './media/media.module';
import { PrivacyModule } from './privacy/privacy.module';
import { ErasersRegistration } from './app.erasers';

export function database(env: (key: string, fallback?: string) => string): TypeOrmModuleOptions {
  const common = {
    autoLoadEntities: true,
    // Schema changes go through migrations (src/migrations); synchronize only for experiments.
    synchronize: env('DB_SYNCHRONIZE', 'false') === 'true',
    migrationsRun: env('DB_MIGRATIONS_RUN', 'true') === 'true',
    migrations: [`${__dirname}/migrations/*.{ts,js}`],
    logging: env('DB_LOGGING', 'false') === 'true',
    // Test suites against a shared server database start from an empty schema.
    dropSchema: env('DB_DROP_SCHEMA', 'false') === 'true',
  };
  switch (env('DB_TYPE', 'sqlite')) {
    case 'postgres':
      return {
        ...common,
        type: 'postgres',
        host: env('DB_HOST', 'localhost'),
        port: Number(env('DB_PORT', '5432')),
        username: env('DB_USERNAME', 'qml_user'),
        password: env('DB_PASSWORD', 'qml_password'),
        database: env('DB_DATABASE', 'qml_db'),
      };
    case 'sqljs': // in-memory: tests and throwaway demos
      return { ...common, type: 'sqljs' };
    default: {
      // SQLite file through sql.js (pure JS): no native build step on any platform.
      const location = env('DB_SQLITE_PATH', './database/qml_database.db');
      mkdirSync(dirname(location), { recursive: true });
      return {
        ...common,
        type: 'sqljs',
        location,
        autoSave: true,
      };
    }
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.development', '.env'],
      validate: validateEnv,
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        database((key, fallback) => config.get(key) || fallback),
    }),
    TypeOrmModule.forFeature([IdempotencyRecord]),
    // Shared counters across instances when Redis is configured. The storage is the
    // module's ThrottlerStorage provider, so Nest runs its shutdown hooks (one per app).
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          { name: 'default', ttl: 60_000, limit: () => Number(config.get('RATE_LIMIT', 600)) },
        ],
        storage: config.get('REDIS_URL')
          ? new RedisThrottlerStorage(config.get('REDIS_URL'))
          : undefined,
      }),
    }),
    CommonModule,
    TenantModule,
    IntegrationsModule,
    QuestionModule,
    AnswerModule,
    CertificatesModule,
    AuthoringModule,
    AnalyticsModule,
    InteropModule,
    BankModule,
    PracticeModule,
    ReviewModule,
    MediaModule,
    PrivacyModule,
  ],
  controllers: [AppController, MetricsController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: ApiKeyGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    ErasersRegistration,
  ],
})
export class AppModule {}
