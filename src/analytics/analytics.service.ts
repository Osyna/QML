import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Answer } from '../answer/entities/answer.entity';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { SessionStep } from '../answer/entities/session-step.entity';
import { apiError } from '../common/api-error';
import { currentTenant } from '../common/request-context';
import { QmlDocument } from '../core';
import { QuestionnaireVersion } from '../question/entities/questionnaire-version.entity';
import { QuestionnaireService } from '../question/questionnaire.service';
import { QuestionMetrics } from './question-metrics';

type Query = Record<string, string>;
type Data = { document: QmlDocument; sessions: QuestionnaireSession[]; questionnaireId: number };
const mean = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const percentage = (s: QuestionnaireSession) =>
  s.maxScore > 0 ? (100 * s.totalScore) / s.maxScore : null;
const csvCell = (value: unknown) => {
  const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly questionnaires: QuestionnaireService,
    @InjectRepository(Answer) private readonly answers: Repository<Answer>,
    @InjectRepository(QuestionnaireSession)
    private readonly sessions: Repository<QuestionnaireSession>,
    @InjectRepository(SessionStep)
    private readonly steps: Repository<SessionStep>,
    @InjectRepository(QuestionnaireVersion)
    private readonly versions: Repository<QuestionnaireVersion>,
    private readonly config: ConfigService,
  ) {}

  private async data(id: number, query: Query, csv = false): Promise<Data> {
    await this.questionnaires.findOne(id);
    const tenantId = currentTenant();
    let document: QmlDocument;
    let versionId: number | undefined;
    if (query.version !== undefined) {
      if (!/^[1-9]\d*$/.test(query.version))
        throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_VERSION', 'Invalid version');
      const version = await this.versions.findOne({
        where: { questionnaireId: id, tenantId, version: Number(query.version) },
      });
      if (!version)
        throw apiError(
          HttpStatus.NOT_FOUND,
          'VERSION_NOT_FOUND',
          'Questionnaire version not found',
        );
      document = version.document;
      versionId = version.id;
    } else {
      document = await this.questionnaires.export(id);
    }
    const builder = this.sessions
      .createQueryBuilder('s')
      .where('s.tenantId = :tenantId AND s.questionnaireId = :id', { tenantId, id });
    if (versionId !== undefined) builder.andWhere('s.versionId = :versionId', { versionId });
    for (const [field, op] of [
      ['from', '>='],
      ['to', '<='],
    ] as const) {
      if (query[field] !== undefined) {
        const value = query[field];
        if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) || Number.isNaN(Date.parse(value)))
          throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_DATE', `Invalid ${field} date`);
        builder.andWhere(`s.startedAt ${op} :${field}`, { [field]: new Date(value) });
      }
    }
    if (csv) {
      const configured = Number(this.config.get('REPORT_MAX_ROWS') ?? 50000);
      const cap = Number.isSafeInteger(configured) && configured > 0 ? configured : 50000;
      builder.take(cap + 1);
      const sessions = await builder.orderBy('s.id', 'ASC').getMany();
      if (sessions.length > cap)
        throw apiError(
          HttpStatus.PAYLOAD_TOO_LARGE,
          'REPORT_TOO_LARGE',
          'Report exceeds row limit',
        );
      await this.hydrateSteps(sessions, tenantId);
      return { document, sessions, questionnaireId: id };
    }
    const sessions = await builder.orderBy('s.id', 'ASC').getMany();
    await this.hydrateSteps(sessions, tenantId);
    return { document, sessions, questionnaireId: id };
  }

  private async hydrateSteps(sessions: QuestionnaireSession[], tenantId: string) {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    for (const session of sessions) session.state.steps = [];
    for (let offset = 0; offset < sessions.length; offset += 500) {
      const rows = await this.steps.find({
        where: { tenantId, sessionId: In(sessions.slice(offset, offset + 500).map((s) => s.id)) },
        order: { position: 'ASC' },
      });
      for (const row of rows) byId.get(row.sessionId)?.state.steps.push(row.record);
    }
  }

  private summary(data: Data) {
    const completed = data.sessions.filter((s) => s.status === 'completed');
    const ranked = completed
      .filter((s) => percentage(s) != null)
      .sort((a, b) => percentage(a)! - percentage(b)! || a.id - b.id);
    const size = Math.ceil(ranked.length * 0.27);
    const lower = new Set(completed.length >= 10 ? ranked.slice(0, size).map((s) => s.id) : []);
    const upper = new Set(completed.length >= 10 ? ranked.slice(-size).map((s) => s.id) : []);
    const metrics = new Map(
      data.document.questions.map((q) => [Number(q.key), new QuestionMetrics(q, upper, lower)]),
    );
    const dropOff: { step: number; reached: number; stopped: number }[] = [];
    for (const session of data.sessions) {
      const count = session.state.steps.length + (session.status === 'completed' ? 0 : 1);
      for (let step = 0; step < count; step++) {
        const row = dropOff[step] ?? (dropOff[step] = { step, reached: 0, stopped: 0 });
        row.reached++;
        if (session.status !== 'completed' && step === count - 1) row.stopped++;
      }
    }
    const passable = completed.filter((s) => s.passed != null);
    return {
      metrics,
      result: () => ({
        totals: {
          sessionsStarted: data.sessions.length,
          sessionsCompleted: completed.length,
          sessionsExpired: data.sessions.filter((s) => s.status === 'expired').length,
          completionRate: data.sessions.length ? completed.length / data.sessions.length : null,
          averagePercentage: mean(completed.map(percentage).filter((v): v is number => v != null)),
          passRate: passable.length
            ? passable.filter((s) => s.passed).length / passable.length
            : null,
          averageTotalTime: mean(
            data.sessions.map((s) =>
              s.state.steps.reduce((sum, step) => sum + (step.timeSpent ?? 0), 0),
            ),
          ),
        },
        questions: data.document.questions.map((q) => metrics.get(Number(q.key))!.result()),
        dropOff,
      }),
    };
  }

  private async aggregate(data: Data, by?: string) {
    const overall = this.summary(data);
    const grouped = new Map<string, QuestionnaireSession[]>();
    const sessionGroups = new Map<number, string>();
    if (by) {
      for (const session of data.sessions) {
        const value = session.metadata?.[by];
        const name =
          value == null ? 'null' : typeof value === 'string' ? value : JSON.stringify(value);
        const list = grouped.get(name) ?? [];
        list.push(session);
        grouped.set(name, list);
        sessionGroups.set(session.id, name);
      }
    }
    const groups = new Map(
      [...grouped].map(([name, sessions]) => [name, this.summary({ ...data, sessions })]),
    );
    const sessionIds = new Set(data.sessions.map((session) => session.id));
    let lastId = 0;
    if (sessionIds.size)
      for (;;) {
        const batch = await this.answers
          .createQueryBuilder('a')
          .where('a.tenantId = :tenantId AND a.questionnaireId = :id AND a.id > :lastId', {
            tenantId: currentTenant(),
            id: data.questionnaireId,
            lastId,
          })
          .orderBy('a.id', 'ASC')
          .take(1000)
          .getMany();
        for (const answer of batch) {
          if (answer.sessionId == null || !sessionIds.has(answer.sessionId)) continue;
          overall.metrics.get(answer.questionId)?.add(answer);
          const group = sessionGroups.get(answer.sessionId);
          if (group !== undefined) groups.get(group)!.metrics.get(answer.questionId)?.add(answer);
        }
        if (batch.length < 1000) break;
        lastId = batch[batch.length - 1].id;
      }
    if (!by) return overall.result();
    return {
      ...overall.result(),
      groups: Object.fromEntries([...groups].map(([name, summary]) => [name, summary.result()])),
    };
  }

  async analytics(id: number, query: Query) {
    return this.aggregate(await this.data(id, query));
  }

  async report(id: number, query: Query) {
    if (query.format && !['json', 'csv'].includes(query.format))
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_FORMAT', 'Invalid report format');
    if (query.by && !/^metadata\.[A-Za-z0-9_-]+$/.test(query.by))
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_GROUP', 'Invalid metadata group');
    const data = await this.data(id, query, query.format === 'csv');
    if (query.format === 'csv') {
      const header = [
        'sessionId',
        'userId',
        'status',
        'startedAt',
        'completedAt',
        'totalScore',
        'maxScore',
        'percentage',
        'passed',
        'metadata',
        ...data.document.questions.map((q) => `q${q.key}`),
      ];
      const rows = data.sessions.map((s) => {
        const responses = new Map(
          s.state.steps.map((step) => [String(step.questionId), step.response]),
        );
        return [
          s.id,
          s.userId,
          s.status,
          s.startedAt.toISOString(),
          s.completedAt?.toISOString(),
          s.totalScore,
          s.maxScore,
          percentage(s),
          s.passed,
          s.metadata ?? {},
          ...data.document.questions.map((q) => responses.get(String(q.key))),
        ]
          .map(csvCell)
          .join(',');
      });
      return [header.join(','), ...rows].join('\r\n') + '\r\n';
    }
    return this.aggregate(data, query.by?.slice('metadata.'.length));
  }
}
