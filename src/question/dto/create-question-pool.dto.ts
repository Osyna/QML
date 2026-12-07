import { IsString, IsOptional, IsArray, IsInt, IsEnum } from 'class-validator';
import { Difficulty } from '../../core';

export class CreateQuestionPoolDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  pool?: number[];

  @IsOptional()
  @IsString()
  version?: string;

  @IsOptional()
  @IsEnum(Difficulty)
  difficulty?: Difficulty;

  @IsOptional()
  @IsString()
  category?: string;
}
