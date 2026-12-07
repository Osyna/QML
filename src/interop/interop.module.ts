import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { urlencoded } from 'express';
import { AnswerModule } from '../answer/answer.module';
import { QuestionModule } from '../question/question.module';
import { LtiPlatform } from './lti-platform.entity';
import { LtiNonce } from './lti/lti-nonce.entity';
import { LtiController, LtiService } from './lti';
import { XapiService } from './xapi';
import { ScormController } from './scorm';

@Module({
  imports: [TypeOrmModule.forFeature([LtiPlatform, LtiNonce]), AnswerModule, QuestionModule],
  controllers: [LtiController, ScormController],
  providers: [LtiService, XapiService],
})
export class InteropModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(urlencoded({ extended: false }))
      .forRoutes(
        { path: 'lti/launch', method: RequestMethod.POST },
        { path: 'lti/login', method: RequestMethod.POST },
      );
  }
}
