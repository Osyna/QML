import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Question } from './entities/question.entity';
import { QuestionPool } from './entities/question-pool.entity';
import { Questionnaire } from './entities/questionnaire.entity';
import { QuestionnaireVersion } from './entities/questionnaire-version.entity';
import { QuestionController } from './question.controller';
import { QuestionPoolController } from './question-pool.controller';
import { QuestionnaireController } from './questionnaire.controller';
import { QuestionService } from './question.service';
import { QuestionPoolService } from './question-pool.service';
import { QuestionnaireService } from './questionnaire.service';

/** Authoring: questions, pools and questionnaire flows. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Question, QuestionPool, Questionnaire, QuestionnaireVersion]),
  ],
  controllers: [QuestionController, QuestionPoolController, QuestionnaireController],
  providers: [QuestionService, QuestionPoolService, QuestionnaireService],
  exports: [TypeOrmModule, QuestionService, QuestionnaireService],
})
export class QuestionModule {}
