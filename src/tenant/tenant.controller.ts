import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUrl, Length, Matches, Min } from 'class-validator';
import { Roles, RootOnly } from '../common/api-key.guard';
import { currentTenant, Role, ROLES } from '../common/request-context';
import { TenantService } from './tenant.service';

class UpdateTenantDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsUrl({ require_tld: false }) webhookUrl?: string;
  @IsOptional() @IsString() @Length(16, 256) webhookSecret?: string;
  @IsOptional() @IsInt() @Min(0) anonymizeAfterDays?: number;
  @IsOptional() @IsInt() @Min(0) deleteAfterDays?: number;
}

class CreateTenantDto {
  @Matches(/^[a-z0-9][a-z0-9-]{1,62}$/, { message: 'id must be a lowercase slug' }) id: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsUrl({ require_tld: false }) webhookUrl?: string;
  @IsOptional() @IsString() @Length(16, 256) webhookSecret?: string;
}

class CreateKeyDto {
  @IsString() @Length(1, 100) name: string;
  @IsIn(ROLES) role: Role;
}

@ApiTags('tenants')
@Controller()
export class TenantController {
  constructor(private readonly tenants: TenantService) {}

  @RootOnly()
  @Get('tenants')
  list() {
    return this.tenants.list();
  }

  /** Creates a tenant and returns its first admin key (shown once). */
  @RootOnly()
  @Post('tenants')
  create(@Body() dto: CreateTenantDto) {
    return this.tenants.create(dto);
  }

  @RootOnly()
  @Patch('tenants/:id')
  update(@Param('id') id: string, @Body() dto: UpdateTenantDto) {
    return this.tenants.update(id, dto);
  }

  @RootOnly()
  @Post('tenants/:id/webhook-secret/rotate')
  rotateTenantSecret(@Param('id') id: string) {
    return this.tenants.rotateWebhookSecret(id);
  }

  @Roles('admin')
  @Post('tenant/webhook-secret/rotate')
  rotateOwnSecret() {
    return this.tenants.rotateWebhookSecret(currentTenant());
  }

  @Roles('admin')
  @Get('keys')
  keys() {
    return this.tenants.listKeys();
  }

  /** The key is returned once; only its hash is stored. */
  @Roles('admin')
  @Post('keys')
  createKey(@Body() dto: CreateKeyDto) {
    return this.tenants.createKey(dto);
  }

  @Roles('admin')
  @Delete('keys/:id')
  revoke(@Param('id', ParseIntPipe) id: number) {
    return this.tenants.revokeKey(id);
  }
}
