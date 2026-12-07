import {
  IsString,
  IsOptional,
  IsArray,
  IsNumber,
  IsEnum,
  IsBoolean,
  Min,
  Max,
  IsIn,
  IsInt,
  IsDate,
  ValidateNested,
  Matches,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Difficulty, PathNode, QuestionnaireType } from '../../core';
import { AttemptScoring, QuestionnaireStatus } from '../entities/questionnaire.entity';

class QuotaDto {
  @IsString() @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/) name: string;
  @IsOptional() @IsString() when?: string;
  @IsInt() @Min(1) limit: number;
}

class ProctoringDto {
  @IsOptional() @IsBoolean() recordEvents?: boolean;
  @IsOptional() @IsBoolean() lockDevice?: boolean;
  @IsOptional() @IsBoolean() lockIp?: boolean;
}

export class CreateQuestionnaireDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsEnum(QuestionnaireType)
  type: QuestionnaireType;

  @IsOptional()
  @IsNumber()
  @Min(1)
  maxQuestions?: number;

  @IsOptional()
  @IsArray()
  pool?: PathNode[];

  @IsOptional()
  @IsString()
  version?: string;

  @IsOptional()
  @IsEnum(Difficulty)
  difficulty?: Difficulty;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  timeLimit?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  points?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  passPercentage?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  passPoints?: number;

  @IsOptional()
  @IsString()
  passText?: string;

  @IsOptional()
  @IsString()
  failText?: string;

  @IsOptional()
  @IsBoolean()
  showResult?: boolean;

  @IsOptional()
  @IsBoolean()
  showFeedback?: boolean;

  @IsOptional()
  @IsString()
  feedback?: string;

  @IsOptional()
  @IsBoolean()
  showDifficulty?: boolean;

  @IsOptional()
  @IsBoolean()
  showCategory?: boolean;

  @IsOptional()
  @IsBoolean()
  showTags?: boolean;

  @IsOptional()
  @IsBoolean()
  showTimeLimit?: boolean;

  @IsOptional()
  @IsBoolean()
  showTime?: boolean;

  @IsOptional()
  @IsBoolean()
  showPoints?: boolean;

  @IsOptional()
  @IsBoolean()
  showScore?: boolean;

  @IsOptional()
  @IsBoolean()
  showPassPercentage?: boolean;

  @IsOptional()
  @IsBoolean()
  showPassPoints?: boolean;

  /** draft: staff only; published: open to respondents; archived: closed. */
  @IsOptional()
  @IsIn(['draft', 'published', 'archived'])
  status?: QuestionnaireStatus;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  opensAt?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  closesAt?: Date;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxAttempts?: number;

  /** Seconds between two attempts of the same user. */
  @IsOptional()
  @IsInt()
  @Min(0)
  retakeDelay?: number;

  @IsOptional()
  @IsIn(['best', 'last', 'average'])
  attemptScoring?: AttemptScoring;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuotaDto)
  quotas?: QuotaDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => ProctoringDto)
  proctoring?: ProctoringDto;
}
