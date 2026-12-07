import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString } from 'class-validator';
import { ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../common/api-key.guard';
import { ListQuery } from '../common/list-query';
import { Outcome } from '../core';
import { AnswerService } from './answer.service';
import { SubmitAnswerDto } from './dto/submit-answer.dto';
import { ReviewAnswerDto } from './dto/start-session.dto';

const OUTCOMES: Outcome[] = [
  'correct',
  'incorrect',
  'partial',
  'recorded',
  'pending',
  'timeout',
  'skipped',
];

class AnswerListQuery extends ListQuery {
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @Type(() => Number) @IsInt() questionId?: number;
  @IsOptional() @Type(() => Number) @IsInt() questionnaireId?: number;
  @IsOptional() @Type(() => Number) @IsInt() sessionId?: number;
  /** `outcome=pending` is the manual review queue. */
  @IsOptional() @IsIn(OUTCOMES) outcome?: Outcome;
}

@ApiTags('answers')
@Controller('answers')
export class AnswerController {
  constructor(private readonly answerService: AnswerService) {}

  @Public()
  @Post()
  submitAnswer(@Body() dto: SubmitAnswerDto) {
    return this.answerService.submitAnswer(dto);
  }

  @Roles('reviewer')
  @Get()
  findAll(@Query() { limit, offset, cursor, ...filter }: AnswerListQuery) {
    return this.answerService.findAll(filter, { limit, offset, cursor });
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.answerService.findOne(id);
  }

  @Roles('reviewer')
  @Patch(':id/review')
  review(@Param('id', ParseIntPipe) id: number, @Body() dto: ReviewAnswerDto) {
    return this.answerService.review(id, dto);
  }
}
