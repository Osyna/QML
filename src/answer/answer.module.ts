import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Answer } from './entities/answer.entity';
import { QuestionnaireSession } from './entities/questionnaire-session.entity';
import { SessionStep } from './entities/session-step.entity';
import { SessionQuota } from './entities/session-quota.entity';
import { SessionIntegrityEvent } from './entities/session-integrity-event.entity';
import { AnswerController } from './answer.controller';
import {
  AttemptController,
  QuestionnaireSessionController,
  SessionDeviceGuard,
} from './questionnaire-session.controller';
import { AnswerService } from './answer.service';
import { QuestionnaireSessionService } from './questionnaire-session.service';
import { QuestionModule } from '../question/question.module';

/** Delivery: respondent sessions, grading log and manual review. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Answer,
      QuestionnaireSession,
      SessionStep,
      SessionQuota,
      SessionIntegrityEvent,
    ]),
    QuestionModule,
  ],
  controllers: [AnswerController, QuestionnaireSessionController, AttemptController],
  providers: [AnswerService, QuestionnaireSessionService, SessionDeviceGuard],
  exports: [QuestionnaireSessionService, AnswerService],
})
export class AnswerModule {}
