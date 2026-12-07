import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { QmlEngine } from '../core';
import { ListQuery } from '../common/list-query';
import { currentTenant, requestContext, ROLES } from '../common/request-context';
import { apiError } from '../common/api-error';
import { contentHash, normalize, searchText } from '../bank/content';
import { QuestionStatusChange } from '../bank/question-status-change.entity';
import { observations, correctness, correlation } from '../bank/statistics';
import { Answer } from '../answer/entities/answer.entity';
import { Questionnaire } from './entities/questionnaire.entity';
import { QuestionPool } from './entities/question-pool.entity';
import { touchContent } from './content-cache';
import { Question } from './entities/question.entity';
import { CreateQuestionDto } from './dto/create-question.dto';
import { UpdateQuestionDto } from './dto/update-question.dto';

type Filters = Partial<Pick<Question, 'category' | 'difficulty' | 'type' | 'status'>> & {
  q?: string;
  tags?: string;
};
const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

function references(value: unknown, questionId: number, pools: Set<number>): boolean {
  if (Array.isArray(value)) return value.some((v) => references(v, questionId, pools));
  if (!value || typeof value !== 'object') return false;
  const node = value as Record<string, unknown>;
  if ((node.type === 'question' || node.type === 'path') && Number(node.question) === questionId)
    return true;
  if ((node.type === 'pool' || node.type === 'adaptive') && pools.has(Number(node.pool)))
    return true;
  return Object.values(node).some((v) => references(v, questionId, pools));
}

@Injectable()
export class QuestionService {
  constructor(
    @InjectRepository(Question)
    private readonly questions: Repository<Question>,
    private readonly engine: QmlEngine,
  ) {}

  async create(
    dto: CreateQuestionDto,
    allowDuplicate = false,
  ): Promise<Question & { duplicates: { id: number; similarity: number }[] }> {
    this.engine.assertValidQuestion(dto);
    const question = this.questions.create(dto);
    await this.assertUnique(question, allowDuplicate);
    const duplicates = await this.nearDuplicates(question);
    touchContent();
    return Object.assign(await this.questions.save(question), { duplicates });
  }

  /** Several questions at once (imports, AI generation), all validated first. */
  async createMany(dtos: CreateQuestionDto[]): Promise<Question[]> {
    dtos.forEach((dto) => this.engine.assertValidQuestion(dto));
    const questions = dtos.map((dto) => this.questions.create(dto));
    for (const question of questions) await this.assertUnique(question, false);
    const hashes = questions.map(contentHash);
    if (new Set(hashes).size !== hashes.length)
      throw apiError(HttpStatus.CONFLICT, 'DUPLICATE_QUESTION', 'Duplicate question');
    touchContent();
    return this.questions.save(questions);
  }

  async findAll(filter: Filters, query: ListQuery): Promise<Question[]> {
    const qb = this.questions
      .createQueryBuilder('q')
      .where('q.tenantId = :tenant', { tenant: currentTenant() });
    for (const key of ['category', 'difficulty', 'type', 'status'] as const) {
      if (filter[key] !== undefined) qb.andWhere(`q.${key} = :${key}`, { [key]: filter[key] });
    }
    const terms = normalize(filter.q ?? '')
      .split(' ')
      .filter(Boolean);
    const tags = (filter.tags ?? '').split(',').map(normalize).filter(Boolean);
    [...terms, ...tags.map((tag) => `|${tag}|`)].forEach((term, i) =>
      qb.andWhere(`q.searchText LIKE :term${i} ESCAPE '\\'`, {
        [`term${i}`]: `%${escapeLike(term)}%`,
      }),
    );
    if (query.cursor !== undefined) qb.andWhere('q.id > :cursor', { cursor: query.cursor });
    return qb
      .orderBy('q.id', 'ASC')
      .take(query.limit ?? 100)
      .skip(query.cursor !== undefined ? 0 : (query.offset ?? 0))
      .getMany();
  }

  async findOne(id: number): Promise<Question> {
    const question = await this.questions.findOne({ where: { id, tenantId: currentTenant() } });
    if (!question) throw new NotFoundException(`Question with ID ${id} not found`);
    return question;
  }

  async update(id: number, dto: UpdateQuestionDto, allowDuplicate = false): Promise<Question> {
    if (dto.status !== undefined) throw new BadRequestException('Use the status endpoint');
    const question = Object.assign(await this.findOne(id), dto);
    this.engine.assertValidQuestion(question);
    await this.assertUnique(question, allowDuplicate);
    touchContent();
    return this.questions.save(question);
  }

  private async assertUnique(question: Question, allow: boolean): Promise<void> {
    // Advisory check: simultaneous creates can both pass before either is saved.
    if (allow) return;
    const qb = this.questions
      .createQueryBuilder('q')
      .where('q.tenantId = :tenant AND q.contentHash = :hash', {
        tenant: currentTenant(),
        hash: contentHash(question),
      });
    if (question.id) qb.andWhere('q.id != :id', { id: question.id });
    if (await qb.getExists())
      throw apiError(HttpStatus.CONFLICT, 'DUPLICATE_QUESTION', 'Duplicate question');
  }

  private async nearDuplicates(question: Question): Promise<{ id: number; similarity: number }[]> {
    const words = [
      ...new Set(
        searchText(question)
          .split(' ')
          .filter((w) => w.length > 2),
      ),
    ];
    if (!words.length) return [];
    const candidates = words.slice(0, 32);
    const counts = await Promise.all(
      candidates.map((word) => {
        const query = this.questions
          .createQueryBuilder('q')
          .where("q.tenantId = :tenant AND q.searchText LIKE :word ESCAPE '\\'", {
            tenant: currentTenant(),
            word: `%${escapeLike(word)}%`,
          });
        if (question.id) query.andWhere('q.id != :id', { id: question.id });
        return query.getCount();
      }),
    );
    const positive = counts.filter((count) => count > 0);
    if (!positive.length && !question.category) return [];
    const rare = candidates[counts.indexOf(Math.min(...positive))] ?? candidates[0];
    const qb = this.questions
      .createQueryBuilder('q')
      .where('q.tenantId = :tenant', { tenant: currentTenant() })
      .andWhere("(q.searchText LIKE :word ESCAPE '\\' OR q.category = :category)", {
        word: `%${escapeLike(rare)}%`,
        category: question.category ?? '',
      })
      .orderBy('q.id', 'ASC')
      .take(500);
    if (question.id) qb.andWhere('q.id != :id', { id: question.id });
    const base = new Set(words);
    return (await qb.getMany())
      .map((candidate) => {
        const other = new Set(
          searchText(candidate)
            .split(' ')
            .filter((w) => w.length > 2),
        );
        const common = [...base].filter((word) => other.has(word)).length;
        return { id: candidate.id, similarity: (2 * common) / (base.size + other.size) };
      })
      .filter((candidate) => candidate.similarity >= 0.85)
      .sort((a, b) => b.similarity - a.similarity);
  }

  async duplicates(id: number) {
    return this.nearDuplicates(await this.findOne(id));
  }

  async history(id: number) {
    await this.findOne(id);
    return this.questions.manager.getRepository(QuestionStatusChange).find({
      where: { tenantId: currentTenant(), questionId: id },
      order: { id: 'ASC' },
    });
  }

  async changeStatus(id: number, status: Question['status'], note?: string) {
    const context = requestContext();
    return this.questions.manager.transaction(async (manager) => {
      const repo = manager.getRepository(Question);
      const question = await repo.findOne({ where: { id, tenantId: currentTenant() } });
      if (!question) throw new NotFoundException('Question not found');
      const author =
        context?.root || (context?.role && ROLES.indexOf(context.role) >= ROLES.indexOf('author'));
      const approval = question.status === 'in-review' && status === 'approved';
      const authorTransition =
        author &&
        ((question.status === 'draft' && status === 'in-review') ||
          (question.status === 'in-review' && status === 'draft') ||
          (status === 'retired' && question.status !== 'retired'));
      if (!approval && !authorTransition)
        throw new ForbiddenException('Status transition not permitted');
      const history = manager.getRepository(QuestionStatusChange);
      if (approval && context?.keyId) {
        const submission = await history.findOne({
          where: { tenantId: currentTenant(), questionId: id, toStatus: 'in-review' },
          order: { id: 'DESC' },
        });
        if (submission?.keyId === context.keyId)
          throw new ForbiddenException('The submitting key cannot approve');
      }
      await history.save(
        history.create({
          tenantId: currentTenant(),
          questionId: id,
          fromStatus: question.status,
          toStatus: status,
          keyId: context?.keyId,
          note,
        }),
      );
      question.status = status;
      touchContent();
      return repo.save(question);
    });
  }

  async stats(id: number) {
    await this.findOne(id);
    const manager = this.questions.manager;
    const tenantId = currentTenant();
    const pools = await manager.getRepository(QuestionPool).find({ where: { tenantId } });
    const poolIds = new Set(pools.filter((p) => p.pool?.includes(id)).map((p) => p.id));
    const questionnaires: { id: number; name: string }[] = [];
    let cursor = 0;
    for (;;) {
      const batch = await manager
        .getRepository(Questionnaire)
        .createQueryBuilder('q')
        .where('q.tenantId = :tenant AND q.id > :cursor', { tenant: tenantId, cursor })
        .orderBy('q.id')
        .take(500)
        .getMany();
      questionnaires.push(
        ...batch
          .filter((q) => references(q.pool, id, poolIds))
          .map(({ id, name }) => ({ id, name })),
      );
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1].id;
    }
    const rows = await observations(manager, id);
    const pairs = rows.flatMap(({ answer, total }) => {
      const value = correctness(answer);
      return value === undefined ? [] : [[value, total] as [number, number]];
    });
    const aggregates = await manager
      .getRepository(Answer)
      .createQueryBuilder('a')
      .select('COUNT(*)', 'count')
      .addSelect('AVG(a.timeSpent)', 'averageTime')
      .addSelect('MAX(a.submittedAt)', 'lastAnswered')
      .where('a.tenantId = :tenant AND a.questionId = :id', { tenant: tenantId, id })
      .getRawOne();
    return {
      questionnaires,
      answersCount: Number(aggregates.count),
      pValue: pairs.length ? pairs.reduce((sum, p) => sum + p[0], 0) / pairs.length : null,
      discrimination: correlation(pairs),
      averageTime: aggregates.averageTime == null ? null : Number(aggregates.averageTime),
      lastAnswered: aggregates.lastAnswered ?? null,
    };
  }

  async remove(id: number): Promise<void> {
    touchContent();
    await this.questions.remove(await this.findOne(id));
  }
}
