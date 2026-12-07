import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { fromCsv, fromGift, fromQti, QmlDocument, toCsv, toGift, toQtiPackage, zip } from '../core';
import { ListQuery } from '../common/list-query';
import { unzip } from '../common/zip-read';
import { QuestionnaireService } from './questionnaire.service';
import { CreateQuestionnaireDto } from './dto/create-questionnaire.dto';
import { UpdateQuestionnaireDto } from './dto/update-questionnaire.dto';

class QuestionnaireListQuery extends ListQuery {
  @IsOptional() @IsString() category?: string;
}

const FORMATS = ['qml', 'gift', 'csv', 'qti'] as const;
type Format = (typeof FORMATS)[number];

class FormatQuery {
  @IsOptional() @IsIn(FORMATS) format?: Format;
}

const text = (body: unknown): string => {
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  throw new BadRequestException('Send the file as text/plain or text/csv');
};

@ApiTags('questionnaires')
@Controller('questionnaires')
export class QuestionnaireController {
  constructor(private readonly questionnaireService: QuestionnaireService) {}

  @Post()
  create(@Body() dto: CreateQuestionnaireDto) {
    return this.questionnaireService.create(dto);
  }

  /** Dry run for no-code editors: every flow issue, nothing saved. */
  @Post('validate')
  @HttpCode(200)
  async validate(@Body() dto: CreateQuestionnaireDto) {
    const issues = await this.questionnaireService.validate(dto);
    return { valid: issues.length === 0, issues };
  }

  /**
   * Import questions + pools + flow in one transaction. `format`: qml (JSON document),
   * gift / csv (text body), qti (IMS QTI 2.1 package, application/zip body).
   */
  @Post('import')
  import(@Body() body: unknown, @Query() { format = 'qml' }: FormatQuery) {
    const doc: QmlDocument =
      format === 'gift'
        ? fromGift(text(body))
        : format === 'csv'
          ? fromCsv(text(body))
          : format === 'qti'
            ? fromQti(this.unpack(body))
            : (body as QmlDocument);
    return this.questionnaireService.import(doc);
  }

  @Get()
  findAll(@Query() { category, ...pageQuery }: QuestionnaireListQuery) {
    return this.questionnaireService.findAll(category, pageQuery);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.questionnaireService.findOne(id);
  }

  /** Portable export; unsupported questions of lossy formats are listed in `x-qml-skipped`. */
  @Get(':id/export')
  async export(
    @Param('id', ParseIntPipe) id: number,
    @Query() { format = 'qml' }: FormatQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const doc = await this.questionnaireService.export(id);
    const name = `questionnaire-${id}`;
    const attach = (ext: string, type: string, skipped?: unknown[]) => {
      res.setHeader('content-type', type);
      res.setHeader('content-disposition', `attachment; filename="${name}.${ext}"`);
      if (skipped?.length) res.setHeader('x-qml-skipped', JSON.stringify(skipped));
    };
    if (format === 'gift') {
      const { text, skipped } = toGift(doc);
      attach('gift.txt', 'text/plain; charset=utf-8', skipped);
      return text;
    }
    if (format === 'csv') {
      attach('csv', 'text/csv; charset=utf-8');
      return toCsv(doc);
    }
    if (format === 'qti') {
      const { files, skipped } = toQtiPackage(doc);
      attach('qti.zip', 'application/zip', skipped);
      return new StreamableFile(Buffer.from(zip(files)));
    }
    return doc;
  }

  /** Publish: open to respondents and freeze the current content as a new version. */
  @Post(':id/publish')
  @HttpCode(200)
  publish(@Param('id', ParseIntPipe) id: number) {
    return this.questionnaireService.publish(id);
  }

  @Get(':id/versions')
  versions(@Param('id', ParseIntPipe) id: number) {
    return this.questionnaireService.listVersions(id);
  }

  @Get(':id/versions/:version')
  version(@Param('id', ParseIntPipe) id: number, @Param('version', ParseIntPipe) version: number) {
    return this.questionnaireService.getVersion(id, version);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateQuestionnaireDto) {
    return this.questionnaireService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.questionnaireService.remove(id);
  }

  private unpack(body: unknown): Record<string, string> {
    if (!Buffer.isBuffer(body))
      throw new BadRequestException('Send the QTI package as application/zip');
    const files = unzip(new Uint8Array(body));
    return Object.fromEntries(
      Object.entries(files)
        .filter(([path]) => path.endsWith('.xml'))
        .map(([path, data]) => [path, Buffer.from(data).toString('utf8')]),
    );
  }
}
