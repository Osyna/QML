import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { QuestionService } from './question.service';
import { CreateQuestionDto } from './dto/create-question.dto';
import { UpdateQuestionDto } from './dto/update-question.dto';
import { ListQuery } from '../common/list-query';
import { Difficulty } from '../core';
import { Roles } from '../common/api-key.guard';

class StatusDto {
  @IsIn(['draft', 'in-review', 'approved', 'retired'])
  status: 'draft' | 'in-review' | 'approved' | 'retired';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

class QuestionListQuery extends ListQuery {
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() difficulty?: Difficulty;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() tags?: string;
  @IsOptional() @IsIn(['draft', 'in-review', 'approved', 'retired']) status?:
    | 'draft'
    | 'in-review'
    | 'approved'
    | 'retired';
}

@Controller('questions')
export class QuestionController {
  constructor(private readonly questionService: QuestionService) {}

  @Post()
  create(@Body() dto: CreateQuestionDto, @Query('allowDuplicate') allowDuplicate?: string) {
    return this.questionService.create(dto, allowDuplicate === 'true');
  }

  @Get()
  findAll(
    @Query() { category, difficulty, type, q, tags, status, ...pageQuery }: QuestionListQuery,
  ) {
    return this.questionService.findAll({ category, difficulty, type, q, tags, status }, pageQuery);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.questionService.findOne(id);
  }

  @Get(':id/duplicates')
  duplicates(@Param('id', ParseIntPipe) id: number) {
    return this.questionService.duplicates(id);
  }

  @Get(':id/history')
  history(@Param('id', ParseIntPipe) id: number) {
    return this.questionService.history(id);
  }

  @Get(':id/stats')
  stats(@Param('id', ParseIntPipe) id: number) {
    return this.questionService.stats(id);
  }

  @Roles('reviewer')
  @Post(':id/status')
  status(@Param('id', ParseIntPipe) id: number, @Body() dto: StatusDto) {
    return this.questionService.changeStatus(id, dto.status, dto.note);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateQuestionDto,
    @Query('allowDuplicate') allowDuplicate?: string,
  ) {
    return this.questionService.update(id, dto, allowDuplicate === 'true');
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.questionService.remove(id);
  }
}
