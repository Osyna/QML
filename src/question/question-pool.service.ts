import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { QuestionPool } from './entities/question-pool.entity';
import { Question } from './entities/question.entity';
import { CreateQuestionPoolDto } from './dto/create-question-pool.dto';
import { UpdateQuestionPoolDto } from './dto/update-question-pool.dto';
import { listOptions, ListQuery } from '../common/list-query';
import { currentTenant } from '../common/request-context';
import { touchContent } from './content-cache';
import { correctness, fit2pl, observations } from '../bank/statistics';

@Injectable()
export class QuestionPoolService {
  constructor(
    @InjectRepository(QuestionPool)
    private readonly pools: Repository<QuestionPool>,
    @InjectRepository(Question)
    private readonly questions: Repository<Question>,
  ) {}

  async create(dto: CreateQuestionPoolDto): Promise<QuestionPool> {
    await this.assertQuestionsExist(dto.pool);
    touchContent();
    return this.pools.save(this.pools.create(dto));
  }

  findAll(category: string | undefined, query: ListQuery): Promise<QuestionPool[]> {
    return this.pools.find(listOptions(query, { category }));
  }

  async findOne(id: number): Promise<QuestionPool> {
    const pool = await this.pools.findOne({ where: { id, tenantId: currentTenant() } });
    if (!pool) throw new NotFoundException(`Question Pool with ID ${id} not found`);
    return pool;
  }

  async update(id: number, dto: UpdateQuestionPoolDto): Promise<QuestionPool> {
    await this.assertQuestionsExist(dto.pool);
    touchContent();
    return this.pools.save(Object.assign(await this.findOne(id), dto));
  }

  async remove(id: number): Promise<void> {
    touchContent();
    await this.pools.remove(await this.findOne(id));
  }

  async addQuestions(id: number, questionIds: number[]): Promise<QuestionPool> {
    await this.assertQuestionsExist(questionIds);
    const pool = await this.findOne(id);
    pool.pool = [...new Set([...(pool.pool ?? []), ...questionIds])];
    touchContent();
    return this.pools.save(pool);
  }

  async removeQuestions(id: number, questionIds: number[]): Promise<QuestionPool> {
    const pool = await this.findOne(id);
    pool.pool = (pool.pool ?? []).filter((qId) => !questionIds.includes(qId));
    touchContent();
    return this.pools.save(pool);
  }

  async calibrate(id: number) {
    const pool = await this.findOne(id);
    const items: { questionId: number; responses: number; irt: { a: number; b: number } }[] = [];
    const skipped: { questionId: number; responses: number }[] = [];
    for (const questionId of [...new Set(pool.pool ?? [])]) {
      const question = await this.questions.findOne({
        where: { id: questionId, tenantId: currentTenant() },
      });
      if (!question) continue;
      const rows = await observations(this.questions.manager, questionId);
      const responses = rows.filter(({ answer }) => correctness(answer) !== undefined).length;
      const irt = fit2pl(rows);
      if (!irt) {
        skipped.push({ questionId, responses });
        continue;
      }
      question.irt = irt;
      await this.questions.save(question);
      items.push({ questionId, responses, irt });
    }
    touchContent();
    return { items, skipped };
  }

  private async assertQuestionsExist(ids: number[] = []): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const found = new Set(
      (
        await this.questions.find({
          select: { id: true },
          where: { id: In(unique), tenantId: currentTenant() },
        })
      ).map((q) => q.id),
    );
    const missing = unique.filter((id) => !found.has(id));
    if (missing.length)
      throw new BadRequestException(`Unknown question ids: ${missing.join(', ')}`);
  }
}
