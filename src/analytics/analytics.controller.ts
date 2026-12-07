import { Controller, Get, Param, ParseIntPipe, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { Roles } from '../common/api-key.guard';
import { AnalyticsService } from './analytics.service';

@Controller('questionnaires/:id')
@Roles('viewer')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('analytics')
  analyticsFor(@Param('id', ParseIntPipe) id: number, @Query() query: Record<string, string>) {
    return this.analytics.analytics(id, query);
  }

  @Get('report')
  async report(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: Record<string, string>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.analytics.report(id, query);
    if (query.format === 'csv') {
      response.type('text/csv');
      response.setHeader('Content-Disposition', `attachment; filename="questionnaire-${id}.csv"`);
    }
    return result;
  }
}
