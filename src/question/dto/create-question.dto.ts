import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { CheckConfig, Difficulty, QuestionContent } from '../../core';

/** Shape checks only; type-specific rules are enforced by the engine (QmlEngine.validateQuestion). */
export class CreateQuestionDto {
  @IsString()
  type: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  minChar?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  maxChar?: number;

  @IsOptional()
  @IsObject()
  check?: CheckConfig;

  @IsOptional()
  @IsNumber()
  @Min(0)
  points?: number;

  @IsOptional()
  @IsBoolean()
  autoHints?: boolean;

  @IsOptional()
  @IsEnum(Difficulty)
  difficulty?: Difficulty;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsIn(['draft', 'approved'])
  status?: 'draft' | 'approved';

  @IsOptional()
  @IsNumber()
  @Min(0)
  timeLimit?: number;

  @IsOptional()
  @IsString()
  version?: string;

  @IsObject()
  content: QuestionContent;
}
