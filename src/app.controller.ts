import { Controller, Get } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Public } from './common/api-key.guard';
import { QmlEngine, QML_VERSION } from './core';

@Public()
@Controller()
export class AppController {
  constructor(
    private readonly engine: QmlEngine,
    private readonly dataSource: DataSource,
  ) {}

  /** Liveness + database readiness, for load balancers and orchestrators. */
  @Get('health')
  async health() {
    await this.dataSource.query('SELECT 1');
    return { status: 'ok', qml: QML_VERSION, ai: !!this.engine.evaluator };
  }

  /** Every supported question type and the response shape it expects: build clients from this. */
  @Get('question-types')
  questionTypes() {
    return this.engine.catalog();
  }
}
