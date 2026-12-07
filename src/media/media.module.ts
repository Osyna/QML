import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { Question } from '../question/entities/question.entity';
import { MEDIA_GATE } from '../common/media-gate';
import { MediaController } from './media.controller';
import { MediaObject } from './media.entity';
import { MediaService } from './media.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([MediaObject, QuestionnaireSession, Question])],
  controllers: [MediaController],
  providers: [MediaService, { provide: MEDIA_GATE, useExisting: MediaService }],
  exports: [MediaService, MEDIA_GATE],
})
export class MediaModule {}
