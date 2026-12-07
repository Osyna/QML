import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsInt,
  IsNumber,
  IsObject,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ReviewAnswerDto } from '../answer/dto/start-session.dto';
import { Public, Roles } from '../common/api-key.guard';
import { ReviewService } from './review.service';

class PeerPolicyDto {
  @IsBoolean() enabled: boolean;
  @IsInt() @Min(1) reviewsPerRespondent: number;
  @IsInt() @Min(1) minCompletedSessions: number;
}

class PercentDto {
  @IsNumber() @Min(0) @Max(100) percent: number;
}

class PolicyDto {
  @IsInt() @Min(1) @Max(5) graders: number;
  @IsDefined()
  @ValidateIf((_o, value) => typeof value === 'number')
  @IsNumber()
  @Min(0)
  disagreement: number | PercentDto;
  @IsBoolean() blind: boolean;
  @IsObject() @ValidateNested() @Type(() => PeerPolicyDto) peer: PeerPolicyDto;
}

@Controller()
export class ReviewController {
  constructor(private readonly review: ReviewService) {}

  @Get('questionnaires/:id/moderation')
  @Roles('author')
  policy(@Param('id', ParseIntPipe) id: number) {
    return this.review.policy(id);
  }

  @Put('questionnaires/:id/moderation')
  @Roles('author')
  setPolicy(@Param('id', ParseIntPipe) id: number, @Body() input: PolicyDto) {
    if (typeof input.disagreement !== 'number') {
      const p = input.disagreement;
      if (
        !p ||
        typeof p !== 'object' ||
        Object.keys(p).length !== 1 ||
        typeof p.percent !== 'number' ||
        !Number.isFinite(p.percent) ||
        p.percent < 0 ||
        p.percent > 100
      )
        throw new BadRequestException('Invalid disagreement');
    }
    return this.review.setPolicy(id, input);
  }

  @Get('review/queue')
  @Roles('reviewer')
  queue() {
    return this.review.queue();
  }

  @Get('review/disputes')
  @Roles('reviewer')
  disputes() {
    return this.review.queue(true);
  }

  @Post('review/answers/:id/grades')
  @Roles('reviewer')
  grade(@Param('id', ParseIntPipe) id: number, @Body() input: ReviewAnswerDto) {
    return this.review.grade(id, input);
  }

  @Post('review/answers/:id/resolve')
  @Roles('reviewer')
  resolve(@Param('id', ParseIntPipe) id: number, @Body() input: ReviewAnswerDto) {
    return this.review.resolve(id, input);
  }

  @Post('sessions/:id/peer-reviews')
  @Public()
  assign(@Param('id', ParseIntPipe) id: number, @Headers('x-session-token') token?: string) {
    return this.review.assign(id, token);
  }

  @Post('sessions/:id/peer-reviews/:assignmentId')
  @Public()
  submit(
    @Param('id', ParseIntPipe) id: number,
    @Param('assignmentId', ParseIntPipe) assignmentId: number,
    @Headers('x-session-token') token: string | undefined,
    @Body() input: ReviewAnswerDto,
  ) {
    return this.review.submitPeer(id, assignmentId, token, input);
  }
}
