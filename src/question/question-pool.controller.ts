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
import { ArrayNotEmpty, IsArray, IsInt, IsOptional, IsString } from 'class-validator';
import { QuestionPoolService } from './question-pool.service';
import { CreateQuestionPoolDto } from './dto/create-question-pool.dto';
import { UpdateQuestionPoolDto } from './dto/update-question-pool.dto';
import { ListQuery } from '../common/list-query';

class PoolListQuery extends ListQuery {
  @IsOptional() @IsString() category?: string;
}

class QuestionIdsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsInt({ each: true })
  questionIds: number[];
}

@Controller('question-pools')
export class QuestionPoolController {
  constructor(private readonly questionPoolService: QuestionPoolService) {}

  @Post()
  create(@Body() dto: CreateQuestionPoolDto) {
    return this.questionPoolService.create(dto);
  }

  @Get()
  findAll(@Query() { category, ...pageQuery }: PoolListQuery) {
    return this.questionPoolService.findAll(category, pageQuery);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.questionPoolService.findOne(id);
  }

  @Post(':id/calibrate')
  calibrate(@Param('id', ParseIntPipe) id: number) {
    return this.questionPoolService.calibrate(id);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateQuestionPoolDto) {
    return this.questionPoolService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.questionPoolService.remove(id);
  }

  @Post(':id/questions')
  addQuestions(@Param('id', ParseIntPipe) id: number, @Body() body: QuestionIdsDto) {
    return this.questionPoolService.addQuestions(id, body.questionIds);
  }

  @Delete(':id/questions')
  removeQuestions(@Param('id', ParseIntPipe) id: number, @Body() body: QuestionIdsDto) {
    return this.questionPoolService.removeQuestions(id, body.questionIds);
  }
}
