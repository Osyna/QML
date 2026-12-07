import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { DataSource, EntityManager, In } from 'typeorm';
import { AnswerService } from '../answer/answer.service';
import { QuestionnaireSessionService } from '../answer/questionnaire-session.service';
import { Answer } from '../answer/entities/answer.entity';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { ReviewAnswerDto } from '../answer/dto/start-session.dto';
import { adoptTenant, currentTenant, requestContext } from '../common/request-context';
import { QmlEngine } from '../core';
import { QuestionnaireService } from '../question/questionnaire.service';
import { Question } from '../question/entities/question.entity';
import { sha256 } from '../tenant/tenant.service';
import {
  ModerationDispute,
  ModerationGrade,
  ModerationPolicy,
  ModerationState,
  PeerAssignment,
} from './review.entity';
class ConcurrentGrade extends Error {}

@Injectable()
export class ReviewService {
  constructor(
    private readonly db: DataSource,
    private readonly answers: AnswerService,
    private readonly sessions: QuestionnaireSessionService,
    private readonly questionnaires: QuestionnaireService,
    private readonly engine: QmlEngine,
  ) {}

  private get tenant() {
    return currentTenant();
  }
  private get grader() {
    return String(requestContext()?.keyId ?? 'root');
  }

  async policy(id: number) {
    await this.questionnaires.findOne(id);
    return this.db
      .getRepository(ModerationPolicy)
      .findOne({ where: { questionnaireId: id, tenantId: this.tenant } });
  }

  async setPolicy(
    id: number,
    input: Pick<ModerationPolicy, 'graders' | 'disagreement' | 'blind' | 'peer'>,
  ) {
    const existing = await this.policy(id);
    const repo = this.db.getRepository(ModerationPolicy);
    return repo.save(
      repo.create({ ...existing, ...input, questionnaireId: id, tenantId: this.tenant }),
    );
  }

  private async question(answer: Answer) {
    if (answer.sessionId) {
      const session = await this.db
        .getRepository(QuestionnaireSession)
        .findOneByOrFail({ id: answer.sessionId, tenantId: this.tenant });
      return this.sessions.prepareForSession(session, answer.questionId);
    }
    const question = await this.db
      .getRepository(Question)
      .findOneBy({ id: answer.questionId, tenantId: this.tenant });
    if (!question) throw new NotFoundException('Question not found');
    return question;
  }

  private async pending(answerId: number) {
    const answer = await this.answers.findOne(answerId);
    const policy = answer.questionnaireId && (await this.policy(answer.questionnaireId));
    if (!policy || answer.outcome !== 'pending')
      throw new NotFoundException('Pending moderated answer not found');
    return { answer, policy };
  }

  private async grades(answerId: number) {
    return this.db.getRepository(ModerationGrade).findBy({ tenantId: this.tenant, answerId });
  }

  async queue(disputes = false) {
    const answers = await this.db
      .getRepository(Answer)
      .find({ where: { tenantId: this.tenant, outcome: 'pending' }, order: { id: 'ASC' } });
    const result = [];
    for (const answer of answers) {
      if (!answer.questionnaireId) continue;
      const policy = await this.policy(answer.questionnaireId);
      if (!policy) continue;
      const dispute = await this.db
        .getRepository(ModerationDispute)
        .findOneBy({ tenantId: this.tenant, answerId: answer.id, resolved: false });
      if (disputes !== !!dispute || (!disputes && policy.peer.enabled)) continue;
      const grades = await this.grades(answer.id);
      if (
        !disputes &&
        (grades.length >= policy.graders || grades.some((g) => g.grader === this.grader))
      )
        continue;
      const question = await this.question(answer);
      const item: Record<string, unknown> = {
        answerId: answer.id,
        questionnaireId: answer.questionnaireId,
        questionText: question.content.text,
        userAnswer: answer.userAnswer,
        rubric: question.check?.rubric,
      };
      if (!policy.blind) {
        item.userId = answer.userId;
        if (answer.sessionId)
          item.metadata = (
            await this.db
              .getRepository(QuestionnaireSession)
              .findOneBy({ id: answer.sessionId, tenantId: this.tenant })
          )?.metadata;
        item.grades = grades;
      }
      result.push(item);
    }
    return result;
  }

  private validate(input: ReviewAnswerDto) {
    if ((input.score === undefined) === (input.criteria === undefined))
      throw new BadRequestException('Provide score or criteria');
  }

  async grade(
    answerId: number,
    input: ReviewAnswerDto,
    peerSessionId?: number,
    assignmentId?: number,
  ) {
    this.validate(input);
    const { answer, policy } = await this.pending(answerId);
    if (policy.peer.enabled !== (peerSessionId !== undefined))
      throw new ForbiddenException('Wrong grading mode');
    const grader = peerSessionId === undefined ? this.grader : `peer:${peerSessionId}`;
    const required = policy.peer.enabled ? policy.peer.reviewsPerRespondent : policy.graders;
    const question = await this.question(answer);
    const result = this.engine.review(question, answer.validationResult, input);
    await this.db
      .createQueryBuilder()
      .insert()
      .into(ModerationState)
      .values({ tenantId: this.tenant, answerId })
      .orIgnore()
      .execute();
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        return await this.db.transaction(async (m) => {
          const stateRepo = m.getRepository(ModerationState);
          const state = await stateRepo.findOneByOrFail({ tenantId: this.tenant, answerId });
          if (state.state !== 'grading') throw new ConflictException('Grading complete');
          const claimed = await stateRepo
            .createQueryBuilder()
            .update()
            .set({ version: () => 'version + 1' })
            .where('id = :id AND version = :version AND state = :state', {
              id: state.id,
              version: state.version,
              state: 'grading',
            })
            .execute();
          if (!claimed.affected) throw new ConcurrentGrade();
          const gradeRepo = m.getRepository(ModerationGrade);
          const grades = await gradeRepo.findBy({ tenantId: this.tenant, answerId });
          if (grades.some((g) => g.grader === grader))
            throw new ConflictException('Already graded');
          if (grades.length >= required) throw new ConflictException('Grading complete');
          if (peerSessionId !== undefined) {
            const claimedAssignment = await m.getRepository(PeerAssignment).update(
              {
                id: assignmentId,
                answerId,
                sessionId: peerSessionId,
                tenantId: this.tenant,
                submitted: false,
              },
              { submitted: true },
            );
            if (!claimedAssignment.affected)
              throw new ConflictException('Assignment already submitted');
          }
          const saved = await gradeRepo.save(
            gradeRepo.create({
              tenantId: this.tenant,
              answerId,
              grader,
              score: result.score,
              criteria: input.criteria,
              feedback: input.feedback,
              peerSessionId,
            }),
          );
          grades.push(saved);
          if (grades.length === required) {
            const scores = grades.map((g) => g.score);
            const threshold =
              typeof policy.disagreement === 'number'
                ? policy.disagreement
                : (result.maxScore * policy.disagreement.percent) / 100;
            if (Math.max(...scores) - Math.min(...scores) > threshold) {
              await m
                .getRepository(ModerationDispute)
                .save({ tenantId: this.tenant, answerId, resolved: false });
              await stateRepo.update(state.id, { state: 'disputed' });
            } else {
              const feedback =
                grades
                  .map((g) => g.feedback)
                  .filter(Boolean)
                  .join('\n\n') || undefined;
              const criteria = grades.every((g) => g.criteria)
                ? Object.fromEntries(
                    (question.check?.rubric ?? []).map((c) => [
                      c.id,
                      grades.reduce((sum, g) => sum + (g.criteria?.[c.id] ?? 0), 0) / grades.length,
                    ]),
                  )
                : undefined;
              await this.answers.review(
                answerId,
                criteria
                  ? { criteria, feedback }
                  : { score: scores.reduce((a, b) => a + b, 0) / scores.length, feedback },
                { moderated: true, manager: m },
              );
              await stateRepo.update(state.id, { state: 'finalized' });
            }
          }
          return { accepted: true };
        });
      } catch (error) {
        if (!(error instanceof ConcurrentGrade)) throw error;
      }
    }
    throw new ConflictException('Concurrent grading; retry');
  }

  async resolve(answerId: number, input: ReviewAnswerDto) {
    this.validate(input);
    const { answer } = await this.pending(answerId);
    const dispute = await this.db
      .getRepository(ModerationDispute)
      .findOneBy({ tenantId: this.tenant, answerId, resolved: false });
    if (!dispute) throw new NotFoundException('Dispute not found');
    if ((await this.grades(answerId)).some((g) => g.grader === this.grader))
      throw new ForbiddenException('A grader cannot resolve their dispute');
    this.engine.review(await this.question(answer), answer.validationResult, input);
    return this.db.transaction(async (m) => {
      const stateRepo = m.getRepository(ModerationState);
      const state = await stateRepo.findOneBy({ tenantId: this.tenant, answerId });
      if (!state || state.state !== 'disputed')
        throw new ConflictException('Dispute already resolved');
      const claimed = await stateRepo
        .createQueryBuilder()
        .update()
        .set({ state: 'finalized', version: () => 'version + 1' })
        .where('id = :id AND version = :version AND state = :state', {
          id: state.id,
          version: state.version,
          state: 'disputed',
        })
        .execute();
      if (!claimed.affected) throw new ConflictException('Dispute already resolved');
      const result = await this.answers.review(answerId, input, { moderated: true, manager: m });
      await m.getRepository(ModerationDispute).update({ id: dispute.id }, { resolved: true });
      return result;
    });
  }

  private async peerSession(id: number, token?: string) {
    const session = await this.db
      .getRepository(QuestionnaireSession)
      .createQueryBuilder('s')
      .addSelect('s.tokenHash')
      .where('s.id = :id', { id })
      .getOne();
    if (!session || !adoptTenant(session.tenantId))
      throw new NotFoundException('Session not found');
    const given = Buffer.from(sha256(token ?? ''));
    if (!token || !timingSafeEqual(given, Buffer.from(session.tokenHash)))
      throw new ForbiddenException('Missing or invalid x-session-token header');
    if (session.status !== 'completed') throw new ForbiddenException('Session must be completed');
    const policy = await this.policy(session.questionnaireId);
    if (!policy?.peer.enabled) throw new NotFoundException('Peer review not enabled');
    const count = await this.db.getRepository(QuestionnaireSession).countBy({
      tenantId: this.tenant,
      questionnaireId: session.questionnaireId,
      status: 'completed',
    });
    if (count < policy.peer.minCompletedSessions)
      throw new ConflictException('Not enough completed sessions');
    return { session, policy };
  }

  async assign(id: number, token?: string) {
    const { session, policy } = await this.peerSession(id, token);
    const assignments = this.db.getRepository(PeerAssignment);
    const outstanding = await assignments.findOneBy({
      tenantId: this.tenant,
      sessionId: id,
      submitted: false,
    });
    if (outstanding) return this.peerView(outstanding);
    const answers = await this.db.getRepository(Answer).findBy({
      tenantId: this.tenant,
      questionnaireId: session.questionnaireId,
      outcome: 'pending',
    });
    const candidates: { answer: Answer; count: number }[] = [];
    for (const answer of answers) {
      if (
        !answer.sessionId ||
        answer.sessionId === id ||
        (session.userId && answer.userId === session.userId)
      )
        continue;
      const target = await this.db
        .getRepository(QuestionnaireSession)
        .findOneBy({ id: answer.sessionId, tenantId: this.tenant, status: 'completed' });
      if (
        !target ||
        (await assignments.findOneBy({ tenantId: this.tenant, answerId: answer.id, sessionId: id }))
      )
        continue;
      const count = await assignments.countBy({ tenantId: this.tenant, answerId: answer.id });
      if (count < policy.peer.reviewsPerRespondent) candidates.push({ answer, count });
    }
    candidates.sort((a, b) => a.count - b.count || a.answer.id - b.answer.id);
    for (const candidate of candidates) {
      for (let slot = 0; slot < policy.peer.reviewsPerRespondent; slot++) {
        await assignments
          .createQueryBuilder()
          .insert()
          .values({ tenantId: this.tenant, answerId: candidate.answer.id, sessionId: id, slot })
          .orIgnore()
          .execute();
        const assignment = await assignments.findOneBy({
          tenantId: this.tenant,
          answerId: candidate.answer.id,
          sessionId: id,
        });
        if (assignment) return this.peerView(assignment);
      }
    }
    throw new NotFoundException('No peer review available');
  }

  private async peerView(assignment: PeerAssignment) {
    const answer = await this.answers.findOne(assignment.answerId);
    const question = await this.question(answer);
    return {
      assignmentId: assignment.id,
      questionText: question.content.text,
      userAnswer: answer.userAnswer,
      rubric: question.check?.rubric,
    };
  }

  async submitPeer(
    id: number,
    assignmentId: number,
    token: string | undefined,
    input: ReviewAnswerDto,
  ) {
    await this.peerSession(id, token);
    const repo = this.db.getRepository(PeerAssignment);
    const assignment = await repo.findOneBy({
      id: assignmentId,
      sessionId: id,
      tenantId: this.tenant,
    });
    if (!assignment) throw new NotFoundException('Assignment not found');
    if (assignment.submitted) throw new ConflictException('Assignment already submitted');
    return this.grade(assignment.answerId, input, id, assignmentId);
  }

  /** A user's review data is everything attached to their sessions, as for retention purges. */
  async eraseUser(m: EntityManager, tenantId: string, userId: string): Promise<number> {
    const sessions = await m
      .getRepository(QuestionnaireSession)
      .find({ where: { tenantId, userId }, select: ['id'] });
    return this.purgeSessions(
      m,
      tenantId,
      sessions.map((s) => s.id),
    );
  }

  async purgeSessions(m: EntityManager, tenantId: string, sessionIds: number[]): Promise<number> {
    if (!sessionIds.length) return 0;
    const answers = await m
      .getRepository(Answer)
      .find({ where: { tenantId, sessionId: In(sessionIds) }, select: ['id'] });
    const answerIds = answers.map((answer) => answer.id);
    let count = 0;
    const authored = await m.delete(ModerationGrade, { tenantId, peerSessionId: In(sessionIds) });
    count += authored.affected ?? 0;
    const assignments = await m.delete(PeerAssignment, { tenantId, sessionId: In(sessionIds) });
    count += assignments.affected ?? 0;
    if (answerIds.length) {
      for (const entity of [ModerationGrade, ModerationDispute, ModerationState, PeerAssignment]) {
        const deleted = await m.delete(entity, { tenantId, answerId: In(answerIds) });
        count += deleted.affected ?? 0;
      }
    }
    return count;
  }
}
