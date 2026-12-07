import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomInt } from 'crypto';
import { DataSource, EntityManager, In, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { Answer } from '../answer/entities/answer.entity';
import { currentTenant } from '../common/request-context';
import { QmlEngine } from '../core/engine';
import { ratingFromResult, review } from '../core/practice';
import { instantiate } from '../core/variants';
import { Question } from '../question/entities/question.entity';
import { PracticeCard, PracticeSync } from './practice.entity';

@Injectable()
export class PracticeService {
  constructor(
    @InjectRepository(PracticeCard) private readonly cards: Repository<PracticeCard>,
    @InjectRepository(Answer) private readonly answers: Repository<Answer>,
    @InjectRepository(Question) private readonly questions: Repository<Question>,
    private readonly engine: QmlEngine,
    private readonly dataSource: DataSource,
  ) {}

  async sync(userId: string) {
    const tenantId = currentTenant();
    return this.dataSource.transaction(async (m) => {
      const cursors = m.getRepository(PracticeSync);
      const cards = m.getRepository(PracticeCard);
      let cursor = await cursors.findOneBy({ tenantId, userId });
      if (!cursor) cursor = cursors.create({ tenantId, userId, lastAnswerId: 0 });
      const rows = await m.getRepository(Answer).find({
        where: { tenantId, userId, id: MoreThan(cursor.lastAnswerId) },
        order: { id: 'ASC' },
        take: 500,
      });
      let imported = 0;
      for (const row of rows) {
        if (row.outcome && ['incorrect', 'partial', 'timeout'].includes(row.outcome)) {
          const deck = row.questionnaireId ?? 0;
          const existing = await cards.findOneBy({
            tenantId,
            userId,
            questionId: row.questionId,
            deck,
          });
          if (!existing) {
            await cards.save(
              cards.create({
                tenantId,
                userId,
                questionId: row.questionId,
                deck,
                due: new Date(),
                interval: 0,
                ease: 2.5,
                reps: 0,
                lapses: 0,
                lastReview: null,
                seed: randomInt(0x7fffffff),
              }),
            );
            imported++;
          } else if (
            (!existing.lastReview || row.submittedAt > existing.lastReview) &&
            existing.due.getTime() > Date.now()
          ) {
            existing.due = new Date();
            await cards.save(existing);
          }
        }
      }
      if (rows.length) cursor.lastAnswerId = rows[rows.length - 1].id;
      await cursors.save(cursor);
      return { imported, hasMore: rows.length === 500 };
    });
  }

  async next(userId: string, deck?: number, limit = 20) {
    const tenantId = currentTenant();
    const cards = await this.cards.find({
      where: {
        tenantId,
        userId,
        due: LessThanOrEqual(new Date()),
        ...(deck === undefined ? {} : { deck }),
      },
      order: { due: 'ASC', id: 'ASC' },
      take: limit,
    });
    if (!cards.length) return [];
    const questions = await this.questions.findBy({
      tenantId,
      id: In(cards.map((card) => card.questionId)),
    });
    const byId = new Map(questions.map((question) => [question.id, question]));
    return cards.flatMap((card) => {
      const question = byId.get(card.questionId);
      return question
        ? [
            {
              questionId: card.questionId,
              deck: card.deck || null,
              due: card.due,
              question: this.engine.present(instantiate(question, card.seed), { seed: card.seed }),
            },
          ]
        : [];
    });
  }

  async answer(userId: string, questionId: number, userAnswer: unknown) {
    const tenantId = currentTenant();
    return this.dataSource.transaction(async (m) => {
      const cards = m.getRepository(PracticeCard);
      const card = await cards.findOne({
        where: { tenantId, userId, questionId, due: LessThanOrEqual(new Date()) },
        order: { due: 'ASC', id: 'ASC' },
      });
      const question =
        card && (await m.getRepository(Question).findOneBy({ tenantId, id: questionId }));
      if (!card || !question) throw new NotFoundException('Due practice card not found');
      const { response, result } = await this.engine.grade(
        instantiate(question, card.seed),
        userAnswer,
      );
      await m.getRepository(Answer).save(
        m.getRepository(Answer).create({
          tenantId,
          userId,
          questionId,
          questionnaireId: card.deck || undefined,
          userAnswer: response ?? null,
          validationResult: result,
          outcome: result.outcome,
          score: result.score,
        }),
      );
      if (['correct', 'partial', 'incorrect', 'timeout'].includes(result.outcome)) {
        Object.assign(card, review(card, ratingFromResult(result), new Date()), {
          seed: randomInt(0x7fffffff),
        });
        await cards.save(card);
      }
      return { result, nextDue: card.due };
    });
  }

  async stats(userId: string) {
    const tenantId = currentTenant();
    const due = await this.cards.countBy({ tenantId, userId, due: LessThanOrEqual(new Date()) });
    const rows = await this.answers.find({
      where: { tenantId, userId },
      order: { submittedAt: 'DESC' },
    });
    const graded = rows.filter((a) =>
      ['correct', 'partial', 'incorrect', 'timeout'].includes(a.outcome ?? ''),
    );
    const retention = graded.length
      ? graded.filter((a) => a.outcome === 'correct').length / graded.length
      : 0;
    const dates = new Set(graded.map((a) => a.submittedAt.toISOString().slice(0, 10)));
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    if (!dates.has(day.toISOString().slice(0, 10))) day.setUTCDate(day.getUTCDate() - 1);
    let streak = 0;
    while (dates.has(day.toISOString().slice(0, 10))) {
      streak++;
      day.setUTCDate(day.getUTCDate() - 1);
    }
    return { due, retention, streak };
  }

  async eraseUser(m: EntityManager, tenantId: string, userId: string): Promise<number> {
    const cards = await m.delete(PracticeCard, { tenantId, userId });
    const cursors = await m.delete(PracticeSync, { tenantId, userId });
    return (cards.affected ?? 0) + (cursors.affected ?? 0);
  }
}
