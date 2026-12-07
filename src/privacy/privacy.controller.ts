import { Controller, Delete, Get, Param } from '@nestjs/common';
import { Roles } from '../common/api-key.guard';
import { currentTenant } from '../common/request-context';
import { PrivacyService } from './privacy.service';

@Roles('admin')
@Controller('users')
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Delete(':userId')
  erase(@Param('userId') userId: string) {
    return this.privacy.erase(currentTenant(), userId);
  }

  @Get(':userId/export')
  export(@Param('userId') userId: string) {
    return this.privacy.export(currentTenant(), userId);
  }
}
