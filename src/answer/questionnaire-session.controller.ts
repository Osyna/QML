import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  CanActivate,
  ExecutionContext,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Public, Roles } from '../common/api-key.guard';
import { ListQuery } from '../common/list-query';
import { SessionStatus } from '../core';
import { QuestionnaireSessionService } from './questionnaire-session.service';
import { SessionAnswerDto, SessionDraftDto, StartSessionDto } from './dto/start-session.dto';
import { BatchSubmitAnswersDto } from './dto/batch-submit-answers.dto';
import { Request } from 'express';

class IntegrityEventDto {
  @IsIn([
    'blur',
    'focus',
    'visibility-hidden',
    'visibility-visible',
    'paste',
    'copy',
    'fullscreen-exit',
    'resize',
  ])
  type: string;

  @IsDateString() at: string;
  @IsOptional() @IsString() @MaxLength(500) detail?: string;
}

class IntegrityEventsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => IntegrityEventDto)
  events: IntegrityEventDto[];
}

@Injectable()
export class SessionDeviceGuard implements CanActivate {
  constructor(private readonly sessions: QuestionnaireSessionService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    await this.sessions.checkDevice(
      Number(request.params.id),
      request.header('x-session-token'),
      request.header('x-qml-device'),
      request.ip,
    );
    return true;
  }
}

class SessionListQuery extends ListQuery {
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @Type(() => Number) @IsInt() questionnaireId?: number;
  @IsOptional() @IsIn(['active', 'completed', 'expired']) status?: SessionStatus;
}

const sessionStartLimit = () => Number(process.env.SESSION_RATE_LIMIT ?? 30);

/**
 * Respondent API. Starting a session returns a `token`; send it back as `x-session-token`
 * on every other call (staff API keys may omit it).
 */
@ApiTags('sessions')
@ApiHeader({ name: 'x-session-token', required: false })
@Controller('sessions')
export class QuestionnaireSessionController {
  constructor(private readonly sessions: QuestionnaireSessionService) {}

  @Public()
  @Throttle({ default: { limit: sessionStartLimit, ttl: 60_000 } })
  @Post()
  start(@Body() dto: StartSessionDto) {
    return this.sessions.start(dto);
  }

  @Roles('reviewer')
  @Get()
  list(@Query() { limit, offset, cursor, ...filter }: SessionListQuery) {
    return this.sessions.list(filter, { limit, offset, cursor });
  }

  @Public()
  @UseGuards(SessionDeviceGuard)
  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number, @Headers('x-session-token') token: string) {
    return this.sessions.get(id, token);
  }

  @Public()
  @UseGuards(SessionDeviceGuard)
  @Post(':id/answer')
  @HttpCode(200)
  answer(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SessionAnswerDto,
    @Headers('x-session-token') token: string,
  ) {
    return this.sessions.answer(id, dto, token);
  }

  /** Save the unsent answer of the current step; returned as `draft` by GET /sessions/:id. */
  @Public()
  @UseGuards(SessionDeviceGuard)
  @Put(':id/draft')
  draft(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SessionDraftDto,
    @Headers('x-session-token') token: string,
  ) {
    return this.sessions.saveDraft(id, dto.userAnswer, token);
  }

  @Public()
  @UseGuards(SessionDeviceGuard)
  @Post(':id/hint')
  @HttpCode(200)
  hint(@Param('id', ParseIntPipe) id: number, @Headers('x-session-token') token: string) {
    return this.sessions.hint(id, token);
  }

  @Public()
  @UseGuards(SessionDeviceGuard)
  @Post(':id/submit')
  @HttpCode(200)
  submit(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BatchSubmitAnswersDto,
    @Headers('x-session-token') token: string,
  ) {
    return this.sessions.submit(id, dto.answers, token);
  }

  @Public()
  @UseGuards(SessionDeviceGuard)
  @Get(':id/results')
  results(@Param('id', ParseIntPipe) id: number, @Headers('x-session-token') token: string) {
    return this.sessions.getResults(id, token);
  }

  @Public()
  @UseGuards(SessionDeviceGuard)
  @Post(':id/events')
  @HttpCode(204)
  events(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: IntegrityEventsDto,
    @Headers('x-session-token') token: string,
  ) {
    return this.sessions.recordEvents(id, token, dto.events);
  }

  @Roles('reviewer')
  @Get(':id/integrity')
  integrity(@Param('id', ParseIntPipe) id: number) {
    return this.sessions.integrity(id);
  }
}

@ApiTags('sessions')
@Controller('questionnaires')
export class AttemptController {
  constructor(private readonly sessions: QuestionnaireSessionService) {}

  /** Attempts of one user, scored with the questionnaire's attemptScoring (best/last/average). */
  @Roles('reviewer')
  @Get(':id/attempts/:userId')
  attempts(@Param('id', ParseIntPipe) id: number, @Param('userId') userId: string) {
    return this.sessions.attempts(id, userId);
  }
}
