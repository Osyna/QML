import { Body, Controller, HttpStatus, Module, Post } from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { apiError } from '../common/api-error';
import { Roles } from '../common/api-key.guard';
import { dtoIssues } from '../common/assert-dto';
import { Difficulty, Issue, QmlEngine, QuestionType } from '../core';
import { OpenAiClient } from '../integrations/openai-evaluator';
import { CreateQuestionDto } from '../question/dto/create-question.dto';
import { QuestionModule } from '../question/question.module';
import { QuestionService } from '../question/question.service';

class GenerateDto {
  @IsOptional() @IsString() @MaxLength(20000) text?: string;
  @IsOptional() @IsString() topic?: string;
  @IsInt() @Min(1) @Max(20) count: number;
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  types?: QuestionType[];
  @IsOptional() @IsEnum(Difficulty) difficulty?: Difficulty;
  @IsOptional() @IsString() language?: string;
  @IsOptional() @IsBoolean() save?: boolean;
}

const fields = (value: unknown, names: string[]) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => names.includes(key)));
};

function clean(value: unknown): CreateQuestionDto {
  const q = fields(value, [
    'type',
    'content',
    'check',
    'points',
    'difficulty',
    'category',
    'minChar',
    'maxChar',
    'autoHints',
    'timeLimit',
    'version',
  ]) as any;
  if (!q || typeof q !== 'object' || Array.isArray(q)) return q;
  q.content = fields(q.content, [
    'text',
    'answers',
    'hints',
    'feedback',
    'multiple',
    'shuffle',
    'range',
    'blanks',
    'pairs',
    'targets',
    'rows',
    'columns',
    'regions',
    'tags',
    'language',
    'starter',
    'tests',
    'accept',
    'maxDuration',
    'multimedia',
    'i18n',
    'variables',
  ]);
  if (q.content && typeof q.content === 'object' && !Array.isArray(q.content)) {
    for (const [name, keys] of Object.entries({
      answers: ['id', 'answerText', 'isCorrect', 'score', 'media'],
      hints: ['hintText', 'cost'],
      pairs: ['left', 'right'],
      regions: ['id', 'shape', 'coords', 'isCorrect'],
      tests: ['input', 'output', 'hidden', 'points'],
    })) {
      if (Array.isArray(q.content[name]))
        q.content[name] = q.content[name].map((item: unknown) => fields(item, keys));
    }
    q.content.feedback = fields(q.content.feedback, ['correct', 'incorrect', 'partial']);
    q.content.range = fields(q.content.range, ['min', 'max', 'step', 'minLabel', 'maxLabel']);
    if (Array.isArray(q.content.answers)) {
      q.content.answers = q.content.answers.map((answer: any, index: number) => {
        if (!answer || typeof answer !== 'object') return answer;
        if (!answer.id) answer.id = `option${index + 1}`;
        if (answer.isCorrect !== undefined)
          answer.isCorrect =
            answer.isCorrect === true || answer.isCorrect === 'true' || answer.isCorrect === 1;
        return answer;
      });
    }
  }
  q.check = fields(q.check, [
    'method',
    'rubric',
    'checkType',
    'sensitivity',
    'prompt',
    'keywords',
    'pattern',
    'flags',
    'caseSensitive',
    'tolerance',
    'partialCredit',
    'threshold',
    'penalty',
  ]);
  if (!q.check || typeof q.check !== 'object' || Array.isArray(q.check)) delete q.check;
  if (Array.isArray(q.check?.rubric))
    q.check.rubric = q.check.rubric.map((item: unknown) =>
      fields(item, ['id', 'criterion', 'points', 'description']),
    );
  return q;
}
function structureIssues(q: CreateQuestionDto, path: string): Issue[] {
  const issues: Issue[] = [];
  const content = q.content as any;
  const add = (field: string) =>
    issues.push({ path: `${path}.${field}`, message: 'invalid structure' });
  if (!content || typeof content !== 'object' || Array.isArray(content)) return issues;
  for (const name of [
    'answers',
    'hints',
    'pairs',
    'regions',
    'tests',
    'blanks',
    'targets',
    'rows',
    'columns',
    'tags',
    'accept',
  ]) {
    if (content[name] !== undefined && !Array.isArray(content[name])) add(`content.${name}`);
  }
  if (
    Array.isArray(content.answers) &&
    content.answers.some(
      (a: any) =>
        !a ||
        typeof a !== 'object' ||
        typeof a.answerText !== 'string' ||
        (a.id !== undefined && typeof a.id !== 'string') ||
        (a.isCorrect !== undefined && typeof a.isCorrect !== 'boolean') ||
        (a.score !== undefined && (typeof a.score !== 'number' || !Number.isFinite(a.score))),
    )
  )
    add('content.answers');
  if (
    Array.isArray(content.hints) &&
    content.hints.some(
      (h: any) =>
        !h ||
        typeof h !== 'object' ||
        typeof h.hintText !== 'string' ||
        (h.cost !== undefined && (typeof h.cost !== 'number' || !Number.isFinite(h.cost))),
    )
  )
    add('content.hints');
  if (
    q.check &&
    (Array.isArray(q.check) ||
      typeof q.check !== 'object' ||
      (q.check.rubric !== undefined &&
        (!Array.isArray(q.check.rubric) ||
          q.check.rubric.some((r) => !r || typeof r !== 'object'))))
  )
    add('check');
  return issues;
}

@Controller('questions')
class AuthoringController {
  constructor(
    private readonly ai: OpenAiClient,
    private readonly engine: QmlEngine,
    private readonly questions: QuestionService,
  ) {}

  @Post('generate')
  @Roles('author')
  async generate(@Body() dto: GenerateDto) {
    if (!this.ai)
      throw apiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'AI_UNAVAILABLE',
        'AI authoring is unavailable',
      );
    const types = dto.types ?? [QuestionType.MCQ, QuestionType.FreeText, QuestionType.YesNo];
    const supported = [
      QuestionType.MCQ,
      QuestionType.Dropdown,
      QuestionType.FreeText,
      QuestionType.Numeric,
      QuestionType.YesNo,
    ];
    if (types.some((type) => !supported.includes(type)))
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'UNSUPPORTED_GENERATION_TYPE',
        `Supported question types: ${supported.join(', ')}`,
      );
    const valid: CreateQuestionDto[] = [];
    const rejected: { question: unknown; issues: Issue[] }[] = [];
    const examples = types.map((type) => {
      let content: Record<string, unknown> = {
        text: 'What is 2 + 2?',
        answers: [
          { id: 'a', answerText: '4', isCorrect: true },
          { id: 'b', answerText: '5', isCorrect: false },
        ],
      };
      if (type === QuestionType.YesNo)
        content = {
          text: 'Is 2 + 2 equal to 4?',
          answers: [
            { id: 'yes', answerText: 'Yes', isCorrect: true },
            { id: 'no', answerText: 'No', isCorrect: false },
          ],
        };
      else if ([QuestionType.FreeText, QuestionType.Numeric].includes(type))
        content = {
          text: 'What is 2 + 2?',
          answers: [{ id: 'a', answerText: '4', isCorrect: true }],
        };
      return { type, content };
    });
    const schemaOf = (value: any, key = ''): any => {
      if (Array.isArray(value)) return { type: 'array', items: schemaOf(value[0]) };
      if (value && typeof value === 'object')
        return {
          type: 'object',
          additionalProperties: false,
          required: Object.keys(value),
          properties: Object.fromEntries(
            Object.entries(value).map(([name, child]) => [name, schemaOf(child, name)]),
          ),
        };
      return key === 'type' ? { type: 'string', enum: [value] } : { type: typeof value };
    };
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['questions'],
      properties: {
        questions: {
          type: 'array',
          items: { anyOf: examples.map((example) => schemaOf(example)) },
        },
      },
    };
    for (let attempt = 0; attempt < 2 && valid.length < dto.count; attempt++) {
      const response = await this.ai.json(
        'Generate factually correct, unambiguous QML questions. Return JSON with a questions array. Use the requested types and the example format. Verify each answer key before returning. Do not include a check field.',
        { ...dto, save: undefined, count: dto.count - valid.length, types, examples },
        { name: 'qml_questions', schema },
      );
      if (!response || !Array.isArray(response.questions))
        throw apiError(
          HttpStatus.BAD_GATEWAY,
          'AI_INVALID_RESPONSE',
          'AI returned an invalid response',
        );
      for (const [index, raw] of response.questions.entries()) {
        const q = clean(raw);
        const path = `questions[${index}]`;
        const issues = dtoIssues(CreateQuestionDto, q, path);
        if (!q || typeof q !== 'object' || Array.isArray(q))
          issues.push({ path, message: 'question must be an object' });
        if (q && !types.includes(q.type as QuestionType))
          issues.push({ path: `${path}.type`, message: 'type was not requested' });
        if (q && typeof q === 'object' && !Array.isArray(q))
          issues.push(...structureIssues(q, path));
        if (valid.length >= dto.count) issues.push({ path, message: 'exceeds requested count' });
        if (!issues.length) {
          try {
            issues.push(
              ...this.engine
                .validateQuestion(q)
                .map((issue) => ({ ...issue, path: `${path}.${issue.path}` })),
            );
          } catch {
            issues.push({ path, message: 'invalid question structure' });
          }
        }
        if (!issues.length) {
          const blind = await this.ai.json(
            'Answer this question independently. Do not assume an answer key. Return JSON with an answer field. For a choice, return its option id.',
            this.engine.present(q),
          );
          try {
            const result = await this.engine.grade(q, blind?.answer);
            if (result.result.outcome !== 'correct')
              issues.push({ path, message: 'answer key disputed' });
          } catch {
            issues.push({ path, message: 'answer key disputed' });
          }
        }
        if (issues.length) rejected.push({ question: raw, issues });
        else valid.push(q);
      }
    }
    return {
      questions: dto.save && valid.length ? await this.questions.createMany(valid) : valid,
      rejected,
    };
  }
}

@Module({ imports: [QuestionModule], controllers: [AuthoringController] })
export class AuthoringModule {}
