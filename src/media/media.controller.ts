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
  Req,
  Res,
} from '@nestjs/common';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Request, Response } from 'express';
import { Public } from '../common/api-key.guard';
import { MediaService } from './media.service';

class UploadDto {
  @IsOptional() @IsInt() @Min(1) sessionId?: number;
  @IsOptional() @IsInt() @Min(1) questionId?: number;
  @IsString() @MaxLength(255) fileName: string;
  @IsString() @MaxLength(255) mimeType: string;
  @IsInt() @Min(1) size: number;
}

@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Public()
  @Post('uploads')
  create(@Body() body: UploadDto, @Headers('x-session-token') token?: string) {
    return this.media.create(body, token);
  }

  @Public()
  @Put('local/:id')
  @HttpCode(204)
  upload(
    @Param('id', ParseIntPipe) id: number,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Headers('content-type') mime: string,
    @Req() request: Request,
  ) {
    return this.media.upload(id, expires, signature, mime, request);
  }

  @Public()
  @Post(':id/complete')
  @HttpCode(204)
  complete(@Param('id', ParseIntPipe) id: number, @Headers('x-session-token') token?: string) {
    return this.media.complete(id, token);
  }

  @Public()
  @Get(':id')
  async get(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-session-token') header: string,
    @Query('token') token: string,
    @Res() response: Response,
  ) {
    const object = await this.media.get(id, header || token);
    const download = await this.media.download(object);
    if (typeof download === 'string') return response.redirect(download);
    response.setHeader('content-type', object.mimeType);
    response.setHeader('content-length', object.size);
    response.setHeader('x-content-type-options', 'nosniff');
    return download.pipe(response);
  }
}
