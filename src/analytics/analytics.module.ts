import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Answer } from '../answer/entities/answer.entity';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { SessionStep } from '../answer/entities/session-step.entity';
import { QuestionnaireVersion } from '../question/entities/questionnaire-version.entity';
import { QuestionModule } from '../question/question.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [
    QuestionModule,
    TypeOrmModule.forFeature([Answer, QuestionnaireSession, QuestionnaireVersion, SessionStep]),
  ],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
})
export class AnalyticsModule {}
