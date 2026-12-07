import { IsArray, IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';

/** Stand-alone grading of one question, outside any session. */
export class SubmitAnswerDto {
  @IsInt()
  questionId: number;

  @IsOptional()
  @IsInt()
  questionnaireId?: number;

  @IsOptional()
  @IsString()
  userId?: string;

  /** Any JSON value; its shape depends on the question type (see GET /question-types). */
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
