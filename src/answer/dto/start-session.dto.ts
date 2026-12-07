import {
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class StartSessionDto {
  @IsInt()
  questionnaireId: number;

  /** Respondent id. When USER_TOKEN_SECRET is set, anonymous callers must send `userToken` instead. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  userId?: string;

  /** HS256 JWT signed by your backend with USER_TOKEN_SECRET; its `sub` becomes the userId. */
  @IsOptional()
  @IsString()
  userToken?: string;

  /** Free integrator context (LMS course, CRM contact...), returned in results and webhooks. */
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  /** Respondent language (BCP 47, e.g. "fr" or "pt-BR") for localized questions. */
  @IsOptional()
  @Matches(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/)
  locale?: string;

  /** Fix the random draw (previews, re-takes with the same questions). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(0x7fffffff)
  seed?: number;

  /** Accessibility accommodation: multiplies time limits (staff API key only). */
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(10)
  timeFactor?: number;
}

export class SessionAnswerDto {
  @IsOptional()
  userAnswer?: unknown;

  /** Step / attempt the client is answering (from the session view): protects against double submits. */
  @IsOptional()
  @IsInt()
  @Min(0)
  step?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  attempt?: number;
}

/** Unsent work on the current question, restored on another device. */
export class SessionDraftDto {
  @IsOptional()
  userAnswer?: unknown;
}

export class ReviewAnswerDto {
  /** Points awarded; or `criteria` for rubric questions. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  score?: number;

  @IsOptional()
  @IsObject()
  criteria?: Record<string, number>;

  @IsOptional()
  @IsString()
  feedback?: string;
}
