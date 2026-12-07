import { Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { Roles } from '../../common/api-key.guard';
import { ListQuery } from '../../common/list-query';
import { OutboxStatus } from './outbox-event.entity';
import { OutboxService } from './outbox.service';

class OutboxQuery extends ListQuery {
  @IsOptional() @IsIn(['pending', 'delivered', 'dead']) status?: OutboxStatus;
}

/** Delivery log of webhooks, xAPI statements and LTI grades; dead events can be replayed. */
@ApiTags('outbox')
@Roles('admin')
@Controller('outbox')
export class OutboxController {
  constructor(private readonly outbox: OutboxService) {}

  @Get()
  list(@Query() { status, limit }: OutboxQuery) {
    return this.outbox.list(status, limit);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@Param('id', ParseIntPipe) id: number) {
    return this.outbox.retry(id);
  }
}
