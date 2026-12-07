import { Global, Injectable, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AnswerModule } from '../answer/answer.module';
import { QuestionModule } from '../question/question.module';
import { MODERATION_GATE } from '../common/moderation-gate';
import { currentTenant } from '../common/request-context';
import { ReviewController } from './review.controller';
import {
  ModerationDispute,
  ModerationGrade,
  ModerationPolicy,
  ModerationState,
  PeerAssignment,
} from './review.entity';
import { ReviewService } from './review.service';

@Injectable()
class ReviewModerationGate {
  constructor(private readonly db: DataSource) {}

  isModerated(questionnaireId: number): Promise<boolean> {
    return this.db
      .getRepository(ModerationPolicy)
      .existsBy({ questionnaireId, tenantId: currentTenant() });
  }
}

@Global()
@Module({
  imports: [
    AnswerModule,
    QuestionModule,
    TypeOrmModule.forFeature([
      ModerationPolicy,
      ModerationGrade,
      ModerationDispute,
      ModerationState,
      PeerAssignment,
    ]),
  ],
  controllers: [ReviewController],
  providers: [
    ReviewService,
    ReviewModerationGate,
    { provide: MODERATION_GATE, useExisting: ReviewModerationGate },
  ],
  exports: [ReviewService, MODERATION_GATE],
})
export class ReviewModule {}
