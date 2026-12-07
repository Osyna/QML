import { HttpStatus, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { instantiate, QmlEngine } from '../core';
import { listOptions, ListQuery } from '../common/list-query';
import { apiError } from '../common/api-error';
import { MEDIA_GATE, MediaGate } from '../common/media-gate';
import { MODERATION_GATE, ModerationGate } from '../common/moderation-gate';
import { adoptTenant, currentTenant } from '../common/request-context';
import { OutboxService } from '../integrations/outbox/outbox.service';
import { Question } from '../question/entities/question.entity';
import { Answer } from './entities/answer.entity';
import { SubmitAnswerDto } from './dto/submit-answer.dto';
import { ReviewAnswerDto } from './dto/start-session.dto';
import { QuestionnaireSessionService } from './questionnaire-session.service';
import { QuestionnaireSession } from './entities/questionnaire-session.entity';

export type AnswerFilter = Partial<
  Pick<Answer, 'userId' | 'questionId' | 'questionnaireId' | 'sessionId' | 'outcome'>
>;

@Injectable()
export class AnswerService {
  constructor(
    @InjectRepository(Answer)
    private readonly answers: Repository<Answer>,
    @InjectRepository(Question)
    private readonly questions: Repository<Question>,
    private readonly sessions: QuestionnaireSessionService,
    private readonly engine: QmlEngine,
    private readonly outbox: OutboxService,
    private readonly dataSource: DataSource,
    @Optional() @Inject(MODERATION_GATE) private readonly moderation?: ModerationGate,
    @Optional() @Inject(MEDIA_GATE) private readonly media?: MediaGate,
  ) {}

  /** Grade one answer outside any session (widgets, practice mode) and log it. */
  async submitAnswer(dto: SubmitAnswerDto): Promise<Answer> {
    const question = await this.questions.findOne({ where: { id: dto.questionId } });
    if (!question || !adoptTenant(question.tenantId))
      throw new NotFoundException(`Question with ID ${dto.questionId} not found`);
    await this.media?.assertOwned(dto.userAnswer, undefined);
    // Stand-alone grading has no session seed: variant questions use their first variant.
    const { response, result } = await this.engine.grade(instantiate(question, 0), dto.userAnswer, {
      usedHints: dto.usedHints,
    });
    return this.answers.save(
      this.answers.create({
        questionId: question.id,
        questionnaireId: dto.questionnaireId,
        userId: dto.userId,
        userAnswer: response ?? null,
        validationResult: result,
        outcome: result.outcome,
        score: result.score,
        usedHints: result.usedHints,
        timeSpent: dto.timeSpent,
      }),
    );
  }

  findAll(filter: AnswerFilter, query: ListQuery): Promise<Answer[]> {
    return this.answers.find(listOptions(query, filter, 'DESC'));
  }

  async findOne(id: number): Promise<Answer> {
    const answer = await this.answers.findOne({ where: { id, tenantId: currentTenant() } });
    if (!answer) throw new NotFoundException(`Answer with ID ${id} not found`);
    return answer;
  }

  /**
   * Human grading (Manual checks, AI outages, rubrics): updates the answer and its session
   * score atomically and queues `answer.reviewed`.
   */
  async review(
    id: number,
    dto: ReviewAnswerDto,
    options?: { moderated?: boolean; manager?: EntityManager },
  ): Promise<Answer> {
    const manager = options?.manager ?? this.dataSource.manager;
    const answer = await manager.findOne(Answer, { where: { id, tenantId: currentTenant() } });
    if (!answer) throw new NotFoundException(`Answer with ID ${id} not found`);
    if (
      answer.questionnaireId &&
      !options?.moderated &&
      (await this.moderation?.isModerated(answer.questionnaireId))
    )
      throw apiError(
        HttpStatus.CONFLICT,
        'MODERATION_REQUIRED',
        'Answers of this questionnaire are graded through /review',
      );
    const question = await this.questionFor(answer, manager);
    const session = answer.sessionId
      ? await manager.findOne(QuestionnaireSession, {
          where: { id: answer.sessionId, tenantId: answer.tenantId },
        })
      : undefined;
    const result = this.engine.review(question, answer.validationResult, dto, {
      locale: session?.locale,
    });
    Object.assign(answer, {
      validationResult: result,
      outcome: result.outcome,
      score: result.score,
    });
    const save = async (m: EntityManager) => {
      await m.save(answer);
      if (answer.sessionId) await this.sessions.applyReview(m, answer.sessionId, answer.id, result);
      await this.outbox.emit(m, 'answer.reviewed', answer, answer.tenantId);
    };
    if (options?.manager) await save(options.manager);
    else await this.dataSource.transaction(save);
    return answer;
  }

  /** The definition the answer was graded against: the session's snapshot when there is one. */
  private async questionFor(answer: Answer, manager: EntityManager) {
    if (answer.sessionId) {
      const session = await manager.findOne(QuestionnaireSession, {
        where: { id: answer.sessionId, tenantId: answer.tenantId },
      });
      if (session) {
        return this.sessions.prepareForSession(session, answer.questionId, manager);
      }
    }
    const question = await manager.findOne(Question, {
      where: { id: answer.questionId, tenantId: answer.tenantId },
    });
    if (!question) throw new NotFoundException(`Question ${answer.questionId} no longer exists`);
    return question;
  }
}
