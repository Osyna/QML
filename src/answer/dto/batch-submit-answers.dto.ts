import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';

export class AnswerSubmission {
  @IsInt()
  questionId: number;

  @IsOptional()
  userAnswer?: unknown;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  usedHints?: number[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  timeSpent?: number;
}

export class BatchSubmitAnswersDto {
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => AnswerSubmission)
  answers: AnswerSubmission[];
}
