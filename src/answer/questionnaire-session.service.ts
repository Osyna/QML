import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Inject,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID, timingSafeEqual } from 'crypto';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  answer,
  compileExpression,
  createSession,
  currentQuestion,
  expire,
  GradeResult,
  instantiate,
  localize,
  pipe,
  sessionScope,
  passed,
  QmlEngine,
  QmlError,
  QuestionDefinition,
  QuestionRef,
  questionRefs,
  randomSeed,
  rescore,
  revealHint,
  StepRecord,
  submitAll,
  variantSeed,
} from '../core';
import { apiError } from '../common/api-error';
import { isStaff } from '../common/api-key.guard';
import { MEDIA_GATE, MediaGate } from '../common/media-gate';
import { verifyJwt } from '../common/jwt';
import { listOptions, ListQuery } from '../common/list-query';
import { sessionsClosed } from '../common/metrics';
import { adoptTenant } from '../common/request-context';
import { OutboxService } from '../integrations/outbox/outbox.service';
import { Questionnaire } from '../question/entities/questionnaire.entity';
import { LoadedVersion, QuestionnaireService } from '../question/questionnaire.service';
import { sha256 } from '../tenant/tenant.service';
import { Answer } from './entities/answer.entity';
import { QuestionnaireSession } from './entities/questionnaire-session.entity';
import { SessionStep } from './entities/session-step.entity';
import { SessionIntegrityEvent } from './entities/session-integrity-event.entity';
import { SessionQuota } from './entities/session-quota.entity';
import { AnswerSubmission } from './dto/batch-submit-answers.dto';
import { SessionAnswerDto, StartSessionDto } from './dto/start-session.dto';

const shown = (flag: boolean | null | undefined, byDefault: boolean) => flag ?? byDefault;

/** Everything one request needs about a session. */
interface Loaded {
  session: QuestionnaireSession;
  questionnaire: Questionnaire;
  version: LoadedVersion;
}

export interface StartOptions {
  userId?: string;
  metadata?: Record<string, unknown>;
  locale?: string;
  seed?: number;
  timeFactor?: number;
}

/**
 * HTTP/persistence adapter around the core session runtime: loads state, lets the
 * engine move it, and saves it with an optimistic lock in one transaction.
 */
@Injectable()
export class QuestionnaireSessionService {
  constructor(
    @InjectRepository(QuestionnaireSession)
    private readonly sessions: Repository<QuestionnaireSession>,
    private readonly questionnaires: QuestionnaireService,
    private readonly engine: QmlEngine,
    private readonly outbox: OutboxService,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    @Optional() @Inject(MEDIA_GATE) private readonly media?: MediaGate,
  ) {}

  async start(dto: StartSessionDto) {
    const questionnaire = await this.questionnaires.findAnyTenant(dto.questionnaireId);
    if (!adoptTenant(questionnaire.tenantId))
      throw new NotFoundException(`Questionnaire with ID ${dto.questionnaireId} not found`);
    const staff = isStaff();
    if (dto.timeFactor && !staff)
      throw new ForbiddenException('timeFactor requires a staff API key');
    return this.startFor(questionnaire, {
      userId: this.respondent(dto, staff),
      metadata: dto.metadata,
      locale: dto.locale,
      seed: dto.seed,
      timeFactor: dto.timeFactor,
    });
  }

  /** Start a session for an already authenticated respondent (REST, LTI launch...). */
  async startFor(questionnaire: Questionnaire, options: StartOptions) {
    await this.assertCanStart(questionnaire, options.userId);
    const quotas = await this.quotaState(questionnaire);
    for (const quota of questionnaire.quotas ?? []) {
      if (
        quotas[quota.name].full &&
        (!quota.when || compileExpression(quota.when)({ metadata: options.metadata ?? {}, quotas }))
      )
        throw apiError(HttpStatus.CONFLICT, 'QUOTA_FULL', `Quota ${quota.name} is full`);
    }
    const version = await this.questionnaires.snapshot(questionnaire);
    const seed = options.seed ?? randomSeed();
    const program = this.program(version, seed);
    if (!questionRefs(program).length)
      throw new BadRequestException('Questionnaire has no questions');

    const state = createSession(program, {
      timeLimit: questionnaire.timeLimit ?? undefined,
      timeFactor: options.timeFactor,
      metadata: options.metadata,
      locale: options.locale,
      context: { quotas },
    });
    if (questionnaire.closesAt) {
      const closes = new Date(questionnaire.closesAt).toISOString();
      if (!state.expiresAt || closes < state.expiresAt) state.expiresAt = closes;
    }
    const token = randomUUID();
    const session = await this.sessions.save(
      this.sessions.create({
        tokenHash: sha256(token),
        questionnaireId: questionnaire.id,
        versionId: version.id,
        userId: options.userId,
        metadata: options.metadata,
        locale: options.locale,
        seed,
        state: this.persistedState(state),
        status: state.status,
        version: 0,
      }),
    );
    const loaded = { session, questionnaire, version };
    session.state = state;
    return { token, ...this.view(loaded) };
  }

  async checkDevice(id: number, token?: string, device?: string, ip?: string) {
    const { session, questionnaire } = await this.load(id, token);
    if (isStaff()) return;
    for (const [field, value, locked] of [
      ['deviceHash', device, questionnaire.proctoring?.lockDevice],
      ['ipHash', ip, questionnaire.proctoring?.lockIp],
    ] as const) {
      if (!locked) continue;
      const hash = value ? sha256(value) : undefined;
      if (!hash)
        throw apiError(HttpStatus.FORBIDDEN, 'DEVICE_MISMATCH', 'Device or IP does not match');
      await this.sessions
        .createQueryBuilder()
        .update()
        .set({ [field]: hash })
        .where('"id" = :id AND "tenantId" = :tenantId', { id, tenantId: session.tenantId })
        .andWhere(`"${field}" IS NULL`)
        .execute();
      const current = await this.sessions.findOne({ where: { id, tenantId: session.tenantId } });
      if (current[field] !== hash) {
        await this.dataSource.manager.save(SessionIntegrityEvent, {
          tenantId: session.tenantId,
          sessionId: id,
          type: field === 'deviceHash' ? 'device-change' : 'ip-change',
          at: new Date().toISOString(),
        });
        throw apiError(HttpStatus.FORBIDDEN, 'DEVICE_MISMATCH', 'Device or IP does not match');
      }
    }
  }

  async recordEvents(
    id: number,
    token: string,
    events: { type: string; at: string; detail?: string }[],
  ) {
    const { session, questionnaire } = await this.load(id, token);
    if (!questionnaire.proctoring?.recordEvents) return;
    await this.dataSource.manager.save(
      SessionIntegrityEvent,
      events.map((event) => ({ ...event, tenantId: session.tenantId, sessionId: id })),
    );
  }

  async integrity(id: number) {
    const { session } = await this.load(id);
    const [events, answers] = await Promise.all([
      this.dataSource.manager.find(SessionIntegrityEvent, {
        where: { tenantId: session.tenantId, sessionId: id },
      }),
      this.dataSource.manager.find(Answer, {
        where: { tenantId: session.tenantId, sessionId: id },
      }),
    ]);
    return [
      ...events.map((event) => ({ type: event.type, at: event.at, detail: event.detail })),
      ...answers.map((answer) => ({
        type: 'answer',
        at: answer.submittedAt.toISOString(),
        answerId: answer.id,
      })),
    ].sort((a, b) => a.at.localeCompare(b.at));
  }

  async get(id: number, token?: string) {
    const loaded = await this.load(id, token);
    if (expire(loaded.session.state)) await this.save(loaded);
    return this.view(loaded);
  }

  /** Step mode: answer the current question, get feedback and the next question. */
  async answer(id: number, dto: SessionAnswerDto, token?: string) {
    const loaded = await this.open(id, token);
    const { session, questionnaire } = loaded;
    await this.media?.assertOwned(dto.userAnswer, session.id);
    const question = this.current(loaded);
    const outcome = await answer(this.engine, session.state, question, dto.userAnswer, {
      step: dto.step,
      attempt: dto.attempt,
    });
    session.draft = null;
    await this.save(loaded, async (m) => {
      const row = await this.log(
        m,
        session,
        question,
        outcome.result,
        dto.userAnswer,
        outcome.step,
      );
      if (outcome.step) outcome.step.answerId = row.id;
    });
    return {
      result: this.presentResult(outcome.result, questionnaire),
      retry: outcome.retry,
      hint: outcome.retry ? outcome.result.hint : undefined,
      session: this.view(loaded),
    };
  }

  /** Save unsent work on the current step (resume on another device). */
  async saveDraft(id: number, userAnswer: unknown, token?: string) {
    const loaded = await this.open(id, token);
    loaded.session.draft = {
      step: loaded.session.state.steps.length,
      userAnswer,
      savedAt: new Date().toISOString(),
    };
    await this.save(loaded);
    return this.view(loaded);
  }

  /** Reveal the next hint of the current question; its cost is deducted server-side. */
  async hint(id: number, token?: string) {
    const loaded = await this.open(id, token);
    const hint = revealHint(this.engine, loaded.session.state, this.current(loaded));
    await this.save(loaded);
    return hint;
  }

  /** Batch mode: answers keyed by question id, replayed along the flow server-side. */
  async submit(id: number, answers: AnswerSubmission[], token?: string) {
    const loaded = await this.open(id, token);
    const { session } = loaded;
    for (const submission of answers)
      await this.media?.assertOwned(submission.userAnswer, session.id);
    const steps = await submitAll(
      this.engine,
      session.state,
      (ref) => this.prepare(loaded, ref),
      answers,
    );
    session.draft = null;
    await this.save(loaded, async (m) => {
      for (const step of steps.filter((s) => s.result.outcome !== 'skipped')) {
        const raw = answers.find((a) => String(a.questionId) === String(step.questionId));
        const question = this.prepare(loaded, step.questionId);
        step.answerId = (
          await this.log(m, session, question, step.result, raw?.userAnswer, step)
        ).id;
      }
    });
    return this.results(loaded);
  }

  async getResults(id: number, token?: string) {
    const loaded = await this.load(id, token);
    if (expire(loaded.session.state)) await this.save(loaded);
    if (loaded.session.state.status === 'active')
      throw new ConflictException('Session is not completed yet');
    return this.results(loaded);
  }

  /** Full, unredacted results (certificates, LMS grade passback, webhooks). */
  async fullResults(id: number) {
    return this.results(await this.load(id), true);
  }

  list(
    filter: Partial<Pick<QuestionnaireSession, 'userId' | 'questionnaireId' | 'status'>>,
    query: ListQuery,
  ) {
    return this.sessions.find({
      ...listOptions<QuestionnaireSession>(query, filter, 'DESC'),
      select: [
        'id',
        'questionnaireId',
        'versionId',
        'userId',
        'metadata',
        'status',
        'totalScore',
        'maxScore',
        'passed',
        'startedAt',
        'completedAt',
      ],
    });
  }

  /** A user's attempts at a questionnaire, combined with its `attemptScoring` rule. */
  async attempts(questionnaireId: number, userId: string) {
    const questionnaire = await this.questionnaires.findOne(questionnaireId);
    const rows = await this.sessions.find({
      where: { questionnaireId, userId, tenantId: questionnaire.tenantId },
      order: { id: 'ASC' },
      select: ['id', 'status', 'totalScore', 'maxScore', 'passed', 'startedAt', 'completedAt'],
    });
    const done = rows.filter((r) => r.status !== 'active');
    const pct = (r: QuestionnaireSession) => (r.maxScore ? (r.totalScore / r.maxScore) * 100 : 0);
    const rule = questionnaire.attemptScoring ?? 'best';
    const score = !done.length
      ? null
      : rule === 'last'
        ? pct(done[done.length - 1])
        : rule === 'average'
          ? done.reduce((s, r) => s + pct(r), 0) / done.length
          : Math.max(...done.map(pct));
    const last = rows[rows.length - 1];
    return {
      questionnaireId,
      userId,
      scoring: rule,
      attempts: rows.length,
      remaining:
        questionnaire.maxAttempts != null
          ? Math.max(0, questionnaire.maxAttempts - rows.length)
          : null,
      nextAttemptAt:
        questionnaire.retakeDelay && last
          ? new Date(new Date(last.startedAt).getTime() + questionnaire.retakeDelay * 1000)
          : null,
      percentage: score === null ? null : Math.round(score * 100) / 100,
      passed:
        score === null || questionnaire.passPercentage == null
          ? (done.at(-1)?.passed ?? null)
          : score >= questionnaire.passPercentage,
      sessions: rows,
    };
  }

  /** Apply a manual review to the step that recorded `answerId` (inside the caller's transaction). */
  async applyReview(
    m: EntityManager,
    sessionId: number,
    answerId: number,
    result: GradeResult,
  ): Promise<void> {
    const session = await m.findOne(QuestionnaireSession, { where: { id: sessionId } });
    if (!session) return;
    const version = await this.questionnaires.loadVersion(session.versionId, m);
    await this.hydrate(session, version, m);
    const index = session.state.steps.findIndex((s) => s.answerId === answerId);
    if (index < 0) return;
    rescore(session.state, index, result);
    const questionnaire = await this.questionnaires.findOne(session.questionnaireId, m);
    await m.update(
      SessionStep,
      { tenantId: session.tenantId, sessionId, position: index },
      {
        record: session.state.steps[index],
      },
    );
    await this.write(m, session, questionnaire);
  }

  /** Question of a session as the respondent sees it: variant drawn, then localized. */
  prepare(loaded: Pick<Loaded, 'session' | 'version'>, ref: QuestionRef): QuestionDefinition {
    const base = loaded.version.question(ref);
    if (!base) throw new NotFoundException(`Question ${ref} is not part of this questionnaire`);
    const labels: Record<string, string> = {};
    for (const step of loaded.session.state.steps) {
      const source = loaded.version.question(step.questionId);
      if (!source) continue;
      const question = localize(
        instantiate(source, variantSeed(loaded.session.seed, step.questionId)),
        loaded.session.locale,
      );
      const values = Array.isArray(step.response) ? step.response : [step.response];
      labels[String(step.questionId)] = values
        .map(
          (value) =>
            question.content.answers?.find((option) => String(option.id) === String(value))
              ?.answerText ?? String(value ?? ''),
        )
        .join(', ');
    }
    return pipe(
      localize(instantiate(base, variantSeed(loaded.session.seed, ref)), loaded.session.locale),
      { ...sessionScope(loaded.session.state), labels },
    );
  }

  async prepareForSession(
    session: QuestionnaireSession,
    ref: QuestionRef,
    manager = this.dataSource.manager,
  ): Promise<QuestionDefinition> {
    const version = await this.questionnaires.loadVersion(session.versionId, manager);
    await this.hydrate(session, version, manager);
    return this.prepare({ session, version }, ref);
  }

  // --- internals -------------------------------------------------------------------------

  /** Who may take the questionnaire: signed user tokens beat self-declared ids. */
  private respondent(dto: StartSessionDto, staff: boolean): string | undefined {
    const secret = this.config.get<string>('USER_TOKEN_SECRET');
    if (dto.userToken) {
      if (!secret) throw new BadRequestException('userToken needs USER_TOKEN_SECRET on the server');
      try {
        const sub = verifyJwt(dto.userToken, secret, 'HS256').sub;
        if (typeof sub !== 'string' || !sub) throw new Error('missing sub');
        return sub;
      } catch (e) {
        throw new ForbiddenException(`Invalid userToken: ${(e as Error).message}`);
      }
    }
    if (dto.userId && secret && !staff)
      throw apiError(
        HttpStatus.FORBIDDEN,
        'USER_TOKEN_REQUIRED',
        'Send a signed userToken instead of userId',
      );
    return dto.userId;
  }

  private async assertCanStart(questionnaire: Questionnaire, userId?: string): Promise<void> {
    const staff = isStaff();
    const now = Date.now();
    if (questionnaire.status !== 'published' && !staff)
      throw apiError(
        HttpStatus.CONFLICT,
        'QUESTIONNAIRE_UNAVAILABLE',
        'Questionnaire is not published',
      );
    if (questionnaire.opensAt && now < new Date(questionnaire.opensAt).getTime())
      throw apiError(
        HttpStatus.CONFLICT,
        'QUESTIONNAIRE_NOT_OPEN',
        `Opens at ${new Date(questionnaire.opensAt).toISOString()}`,
      );
    if (questionnaire.closesAt && now >= new Date(questionnaire.closesAt).getTime())
      throw apiError(HttpStatus.CONFLICT, 'QUESTIONNAIRE_CLOSED', 'Questionnaire is closed');
    if (!userId) return;
    const mine = await this.sessions.find({
      where: { questionnaireId: questionnaire.id, userId, tenantId: questionnaire.tenantId },
      select: ['id', 'status', 'startedAt'],
      order: { id: 'DESC' },
    });
    const maxActive = Number(this.config.get('MAX_ACTIVE_SESSIONS', 3));
    if (mine.filter((s) => s.status === 'active').length >= maxActive)
      throw apiError(
        HttpStatus.TOO_MANY_REQUESTS,
        'TOO_MANY_SESSIONS',
        `At most ${maxActive} active sessions per user`,
      );
    if (questionnaire.maxAttempts != null && mine.length >= questionnaire.maxAttempts)
      throw apiError(
        HttpStatus.CONFLICT,
        'ATTEMPTS_EXHAUSTED',
        `All ${questionnaire.maxAttempts} attempts are used`,
      );
    const next =
      mine[0] && new Date(mine[0].startedAt).getTime() + (questionnaire.retakeDelay ?? 0) * 1000;
    if (questionnaire.retakeDelay && next > now)
      throw apiError(
        HttpStatus.CONFLICT,
        'RETAKE_TOO_SOON',
        `Next attempt at ${new Date(next).toISOString()}`,
      );
  }

  private async load(id: number, token?: string): Promise<Loaded> {
    const session = await this.sessions
      .createQueryBuilder('s')
      .addSelect('s.tokenHash')
      .where('s.id = :id', { id })
      .getOne();
    if (!session || !adoptTenant(session.tenantId))
      throw new NotFoundException(`Session with ID ${id} not found`);
    const given = Buffer.from(sha256(token ?? ''));
    const tokenOk = !!token && timingSafeEqual(given, Buffer.from(session.tokenHash));
    if (!tokenOk && !isStaff())
      throw new ForbiddenException('Missing or invalid x-session-token header');
    const [questionnaire, version] = await Promise.all([
      this.questionnaires.findOne(session.questionnaireId),
      this.questionnaires.loadVersion(session.versionId),
    ]);
    await this.hydrate(session, version);
    session.state.context = { quotas: await this.quotaState(questionnaire) };
    return { session, questionnaire, version };
  }

  /** Load an answerable session; an overdue one is closed and reported as expired. */
  private async open(id: number, token?: string): Promise<Loaded> {
    const loaded = await this.load(id, token);
    const { state } = loaded.session;
    if (expire(state)) {
      await this.save(loaded);
      throw new QmlError('SESSION_EXPIRED', 'The time limit of this questionnaire is over');
    }
    if (state.status !== 'active')
      throw new QmlError('SESSION_CLOSED', `Session is ${state.status}`);
    return loaded;
  }

  private current(loaded: Loaded): QuestionDefinition | undefined {
    const ref = currentQuestion(loaded.session.state);
    return ref === undefined ? undefined : this.prepare(loaded, ref);
  }

  private log(
    m: EntityManager,
    session: QuestionnaireSession,
    question: QuestionDefinition,
    result: GradeResult,
    raw: unknown,
    step?: StepRecord,
  ) {
    return m.save(
      m.create(Answer, {
        tenantId: session.tenantId,
        questionId: Number(question.id),
        questionnaireId: session.questionnaireId,
        sessionId: session.id,
        userId: session.userId,
        userAnswer: step?.response ?? raw ?? null,
        validationResult: result,
        outcome: result.outcome,
        score: result.score,
        usedHints: result.usedHints,
        timeSpent: step?.timeSpent,
      }),
    );
  }

  /**
   * Run `work` and the session write in one transaction. When the session closes, the
   * `session.completed` event is queued in the same transaction (transactional outbox).
   */
  private persistedState(state: QuestionnaireSession['state']): QuestionnaireSession['state'] {
    const position: Partial<QuestionnaireSession['state']> = { ...state };
    delete position.program;
    delete position.steps;
    delete position.context;
    return position as QuestionnaireSession['state'];
  }

  private readonly programs = new Map<string, QuestionnaireSession['state']['program']>();

  private program(version: LoadedVersion, seed: number) {
    const key = `${version.id}:${seed}`;
    let program = this.programs.get(key);
    if (program) this.programs.delete(key);
    else program = this.questionnaires.buildProgram(version.document, seed);
    this.programs.set(key, program);
    if (this.programs.size > 200) this.programs.delete(this.programs.keys().next().value);
    return program;
  }

  private async hydrate(
    session: QuestionnaireSession,
    version: LoadedVersion,
    m = this.dataSource.manager,
  ) {
    const rows = await m.find(SessionStep, {
      where: { tenantId: session.tenantId, sessionId: session.id },
      order: { position: 'ASC' },
    });
    session.state = {
      ...session.state,
      program: this.program(version, session.seed),
      steps: rows.map((row) => row.record),
    };
  }

  async purgeSessions(m: EntityManager, tenantId: string, sessionIds: number[]): Promise<number> {
    if (!sessionIds.length) return 0;
    let deleted = 0;
    for (let offset = 0; offset < sessionIds.length; offset += 500) {
      const where = { tenantId, sessionId: In(sessionIds.slice(offset, offset + 500)) };
      for (const entity of [SessionStep, SessionQuota, SessionIntegrityEvent]) {
        deleted += (await m.delete(entity, where)).affected ?? 0;
      }
    }
    return deleted;
  }

  async eraseUser(m: EntityManager, tenantId: string, userId: string): Promise<number> {
    const sessions = await m.find(QuestionnaireSession, {
      where: { tenantId, userId },
      select: ['id'],
    });
    await this.purgeSessions(
      m,
      tenantId,
      sessions.map((session) => session.id),
    );
    for (const session of sessions) {
      await m.delete(Answer, { tenantId, sessionId: session.id });
    }
    await m.delete(Answer, { tenantId, userId });
    await m.delete(QuestionnaireSession, { tenantId, userId });
    return sessions.length;
  }

  private async save(loaded: Loaded, work?: (m: EntityManager) => Promise<unknown>) {
    const { session, questionnaire } = loaded;
    const wasActive = session.status === 'active';
    await this.dataSource.transaction(async (m) => {
      await this.write(m, session, questionnaire);
      await work?.(m);
      const existing = await m.count(SessionStep, {
        where: { tenantId: session.tenantId, sessionId: session.id },
      });
      for (let position = existing; position < session.state.steps.length; position++) {
        await m.save(
          m.create(SessionStep, {
            tenantId: session.tenantId,
            sessionId: session.id,
            position,
            record: session.state.steps[position],
          }),
        );
      }
      if (wasActive && session.state.status === 'completed') {
        const scope = sessionScope(session.state);
        for (const quota of questionnaire.quotas ?? []) {
          if (!quota.when || compileExpression(quota.when)(scope))
            await m.save(
              m.create(SessionQuota, {
                tenantId: session.tenantId,
                questionnaireId: questionnaire.id,
                sessionId: session.id,
                name: quota.name,
              }),
            );
        }
      }
      if (wasActive && session.status !== 'active') {
        await this.outbox.emit(
          m,
          'session.completed',
          this.results(loaded, true),
          session.tenantId,
        );
        sessionsClosed.inc({ status: session.status });
      }
    });
  }

  /** Optimistic lock: a concurrent writer makes this update match no row. */
  private async write(
    m: EntityManager,
    session: QuestionnaireSession,
    questionnaire: Questionnaire,
  ): Promise<void> {
    const { state } = session;
    const changes = {
      state: this.persistedState(state),
      draft: session.draft ?? null,
      status: state.status,
      totalScore: state.totalScore,
      maxScore: state.maxScore,
      passed: passed(state, questionnaire) ?? null,
      completedAt: state.status === 'active' ? null : (session.completedAt ?? new Date()),
      version: session.version + 1,
    };
    const res = await m.update(
      QuestionnaireSession,
      { id: session.id, version: session.version },
      changes,
    );
    if (!res.affected)
      throw new ConflictException('Session was modified concurrently; reload it and retry');
    Object.assign(session, changes, { state });
  }

  private async quotaState(
    questionnaire: Questionnaire,
  ): Promise<Record<string, { full: boolean }>> {
    const quotas: Record<string, { full: boolean }> = {};
    for (const quota of questionnaire.quotas ?? []) {
      const count = await this.dataSource.manager.count(SessionQuota, {
        where: {
          tenantId: questionnaire.tenantId,
          questionnaireId: questionnaire.id,
          name: quota.name,
        },
      });
      quotas[quota.name] = { full: count >= quota.limit };
    }
    return quotas;
  }

  private presentQuestion(question: QuestionDefinition, loaded: Loaded) {
    const { session, questionnaire } = loaded;
    const view = this.engine.present(question, {
      seed: session.seed + session.state.steps.length,
      revealedHints: session.state.hints,
    });
    if (!shown(questionnaire.showDifficulty, false)) delete view.difficulty;
    if (!shown(questionnaire.showCategory, false)) delete view.category;
    if (!shown(questionnaire.showTags, false)) delete view.tags;
    if (!shown(questionnaire.showTimeLimit, true)) delete view.timeLimit;
    else if (view.timeLimit && session.state.timeFactor)
      view.timeLimit = Number(view.timeLimit) * session.state.timeFactor;
    if (!shown(questionnaire.showPoints, true)) delete view.points;
    return view;
  }

  /** Honour the questionnaire's showResult / showFeedback / showScore switches. */
  private presentResult(
    result: GradeResult,
    questionnaire: Questionnaire,
    full = false,
  ): Partial<GradeResult> {
    if (full) return result;
    if (!shown(questionnaire.showResult, true)) return { outcome: 'recorded', feedback: 'Sent' };
    const out: Partial<GradeResult> = { ...result };
    if (!shown(questionnaire.showFeedback, true)) {
      delete out.feedback;
      delete out.details;
    }
    if (!shown(questionnaire.showScore, true)) {
      delete out.score;
      delete out.maxScore;
      delete out.percentage;
      delete out.hintCost;
    }
    return out;
  }

  private view(loaded: Loaded) {
    const { session, questionnaire, version } = loaded;
    const { state } = session;
    const question = state.status === 'active' ? this.current(loaded) : undefined;
    const linear = state.program.code.every((i) => i.op === 'ask' && !i.branches);
    const draft = session.draft?.step === state.steps.length ? session.draft : undefined;
    return {
      id: session.id,
      questionnaireId: session.questionnaireId,
      version: version.version,
      userId: session.userId,
      metadata: session.metadata,
      locale: session.locale ?? undefined,
      proctoring: questionnaire.proctoring ?? undefined,
      status: state.status,
      step: state.steps.length,
      progress: {
        answered: state.steps.length,
        total: linear ? state.program.code.length : undefined,
      },
      score: shown(questionnaire.showScore, true)
        ? { total: state.totalScore, max: state.maxScore }
        : undefined,
      attempt: state.attempts,
      expiresAt: state.expiresAt,
      startedAt: session.startedAt,
      completedAt: session.completedAt ?? undefined,
      draft: draft ? { userAnswer: draft.userAnswer, savedAt: draft.savedAt } : undefined,
      question: question ? this.presentQuestion(question, loaded) : undefined,
    };
  }

  private results(loaded: Loaded, full = false) {
    const { session, questionnaire } = loaded;
    const { state } = session;
    const showAnswers =
      full || (shown(questionnaire.showResult, true) && shown(questionnaire.showFeedback, true));
    const showScore = full || shown(questionnaire.showScore, true);
    const isPassed = passed(state, questionnaire);
    return {
      sessionId: session.id,
      questionnaireId: questionnaire.id,
      questionnaireName: questionnaire.name,
      version: loaded.version.version,
      userId: session.userId,
      metadata: session.metadata,
      status: state.status,
      totalScore: showScore ? state.totalScore : undefined,
      maxScore: showScore ? state.maxScore : undefined,
      percentage: !showScore
        ? undefined
        : state.maxScore
          ? Math.round((state.totalScore / state.maxScore) * 10000) / 100
          : 0,
      passed: isPassed ?? null,
      pendingReview: state.pendingReview,
      ability: state.ability,
      message:
        isPassed === true
          ? questionnaire.passText
          : isPassed === false
            ? questionnaire.failText
            : undefined,
      questionsAnswered: state.steps.filter((s) => s.result.outcome !== 'skipped').length,
      totalQuestions: state.steps.length,
      totalTimeSpent: state.steps.reduce((t, s) => t + (s.timeSpent ?? 0), 0),
      results:
        !full && !shown(questionnaire.showResult, true)
          ? []
          : state.steps.map((s, step) => {
              const q = loaded.version.question(s.questionId) && this.prepare(loaded, s.questionId);
              return {
                step,
                questionId: s.questionId,
                questionText: q?.content.text,
                userAnswer: s.response,
                validationResult: this.presentResult(s.result, questionnaire, full),
                correctAnswer: showAnswers && q ? this.engine.solution(q) : undefined,
              };
            }),
      startedAt: session.startedAt,
      completedAt: session.completedAt,
    };
  }
}
