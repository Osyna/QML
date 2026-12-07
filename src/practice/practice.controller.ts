import { Body, Controller, Get, Headers, Post, Query, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Type } from 'class-transformer';
import { IsDefined, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { isStaff, Public } from '../common/api-key.guard';
import { verifyJwt } from '../common/jwt';
import { adoptTenant } from '../common/request-context';
import { PracticeService } from './practice.service';

class PracticeQuery {
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) deck?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
class PracticeAnswer {
  @IsInt() @Min(1) questionId: number;
  @IsDefined() userAnswer: unknown;
}

@Public()
@Controller('practice')
export class PracticeController {
  constructor(
    private readonly practice: PracticeService,
    private readonly config: ConfigService,
  ) {}

  private identity(token?: string, userId?: string): string {
    if (userId && isStaff()) return userId;
    const secret = this.config.get<string>('USER_TOKEN_SECRET');
    if (!token || !secret) throw new UnauthorizedException('A valid user token is required');
    try {
      const payload = verifyJwt(token, secret, 'HS256');
      if (
        typeof payload.sub !== 'string' ||
        !payload.sub ||
        (payload.tenantId !== undefined &&
          (typeof payload.tenantId !== 'string' ||
            !payload.tenantId ||
            !adoptTenant(payload.tenantId)))
      )
        throw new Error('Invalid identity');
      return payload.sub;
    } catch {
      throw new UnauthorizedException('Invalid user token');
    }
  }

  @Post('sync')
  sync(@Headers('x-qml-user-token') token: string, @Query() query: PracticeQuery) {
    return this.practice.sync(this.identity(token, query.userId));
  }

  @Get('next')
  next(@Headers('x-qml-user-token') token: string, @Query() query: PracticeQuery) {
    return this.practice.next(this.identity(token, query.userId), query.deck, query.limit);
  }

  @Post('answer')
  answer(
    @Headers('x-qml-user-token') token: string,
    @Query() query: PracticeQuery,
    @Body() body: PracticeAnswer,
  ) {
    return this.practice.answer(
      this.identity(token, query.userId),
      body.questionId,
      body.userAnswer,
    );
  }

  @Get('stats')
  stats(@Headers('x-qml-user-token') token: string, @Query() query: PracticeQuery) {
    return this.practice.stats(this.identity(token, query.userId));
  }
}
