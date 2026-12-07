import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource, In, Repository } from 'typeorm';
import {
  checkFlow,
  compileFlow,
  compileExpression,
  createRng,
  expandFlow,
  flowQuestionRefs,
  Issue,
  PathNode,
  PathNodeType,
  poolIds,
  Program,
  QML_VERSION,
  QmlDocument,
  QmlEngine,
  QuestionDefinition,
  QuestionnaireType,
  QuestionRef,
  remapFlow,
  validateDocument,
} from '../core';
import { dtoIssues, throwIfIssues } from '../common/assert-dto';
import { listOptions, ListQuery } from '../common/list-query';
import { currentTenant } from '../common/request-context';
import { ContentCache, touchContent } from './content-cache';
import { Questionnaire } from './entities/questionnaire.entity';
import { QuestionnaireVersion } from './entities/questionnaire-version.entity';
import { Question } from './entities/question.entity';
import { QuestionPool } from './entities/question-pool.entity';
import { CreateQuestionnaireDto } from './dto/create-questionnaire.dto';
import { UpdateQuestionnaireDto } from './dto/update-questionnaire.dto';
import { CreateQuestionDto } from './dto/create-question.dto';
import { CreateQuestionPoolDto } from './dto/create-question-pool.dto';

const META = ['id', 'createdAt', 'updatedAt', 'tenantId'] as const;
const omit = <T extends object>(o: T, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

type FlowSource = Pick<Questionnaire, 'type' | 'pool' | 'maxQuestions'>;

/** RandomQuestions is a flow wrapped in a random group of `maxQuestions`. */
const flowOf = (q: FlowSource): PathNode[] =>
  q.type === QuestionnaireType.RandomQuestions
    ? [
        {
          type: PathNodeType.Group,
          pick: q.maxQuestions ?? undefined,
          shuffle: true,
          nodes: q.pool ?? [],
        },
      ]
    : (q.pool ?? []);

/** A snapshot ready to run: its document plus question lookup by id. */
export interface LoadedVersion {
  id: number;
  version: number;
  questionnaireId: number;
  document: QmlDocument;
  question(ref: QuestionRef): QuestionDefinition | undefined;
}

const VERSION_CACHE_SIZE = 200;

@Injectable()
export class QuestionnaireService {
  /** questionnaire id -> latest snapshot id (invalidated by any authoring write). */
  private readonly latest: ContentCache<number>;
  /** Snapshots are immutable: plain LRU. */
  private readonly loaded = new Map<number, LoadedVersion>();
  private readonly snapshots = new Map<number, Promise<LoadedVersion>>();

  constructor(
    @InjectRepository(Questionnaire)
    private readonly questionnaires: Repository<Questionnaire>,
    @InjectRepository(Question)
    private readonly questions: Repository<Question>,
    @InjectRepository(QuestionPool)
    private readonly pools: Repository<QuestionPool>,
    @InjectRepository(QuestionnaireVersion)
    private readonly versions: Repository<QuestionnaireVersion>,
    private readonly dataSource: DataSource,
    private readonly engine: QmlEngine,
    config: ConfigService,
  ) {
    this.latest = new ContentCache(Number(config.get('CACHE_TTL_MS', 5000)));
  }

  async create(dto: CreateQuestionnaireDto): Promise<Questionnaire> {
    throwIfIssues(await this.validate(dto), 'Invalid questionnaire flow');
    touchContent();
    return this.questionnaires.save(this.questionnaires.create(dto));
  }

  findAll(category: string | undefined, query: ListQuery): Promise<Questionnaire[]> {
    return this.questionnaires.find(listOptions(query, { category }));
  }

  async findOne(id: number, manager = this.dataSource.manager): Promise<Questionnaire> {
    const questionnaire = await manager.getRepository(Questionnaire).findOne({
      where: { id, tenantId: currentTenant() },
    });
    if (!questionnaire) throw new NotFoundException(`Questionnaire with ID ${id} not found`);
    return questionnaire;
  }

  /** Any tenant: respondents address questionnaires by id only. */
  async findAnyTenant(id: number): Promise<Questionnaire> {
    const questionnaire = await this.questionnaires.findOne({ where: { id } });
    if (!questionnaire) throw new NotFoundException(`Questionnaire with ID ${id} not found`);
    return questionnaire;
  }

  async update(id: number, dto: UpdateQuestionnaireDto): Promise<Questionnaire> {
    const questionnaire = Object.assign(await this.findOne(id), dto);
    throwIfIssues(await this.validate(questionnaire), 'Invalid questionnaire flow');
    touchContent();
    return this.questionnaires.save(questionnaire);
  }

  async remove(id: number): Promise<void> {
    touchContent();
    await this.questionnaires.remove(await this.findOne(id));
  }

  /** Every structural problem of a flow: unknown questions / pools / labels, goto loops... */
  async validate(q: FlowSource & Partial<Pick<Questionnaire, 'quotas'>>): Promise<Issue[]> {
    const nodes = flowOf(q);
    const { pools, issues } = await this.loadPools(poolIds(nodes));
    if (issues.length) return issues;
    const names = new Set<string>();
    for (const quota of q.quotas ?? []) {
      if (names.has(quota.name))
        issues.push({ path: 'quotas', message: `duplicate quota ${quota.name}` });
      names.add(quota.name);
      if (quota.when) {
        try {
          compileExpression(quota.when);
        } catch {
          issues.push({ path: 'quotas', message: `invalid expression for quota ${quota.name}` });
        }
      }
    }
    issues.push(
      ...checkFlow(expandFlow(nodes, { rng: createRng(0), pools, drawAll: true })).issues,
    );
    const refs = [...new Set([...flowQuestionRefs(nodes), ...Object.values(pools).flat()])].map(
      Number,
    );
    const rows = await this.questions.find({
      where: { id: In(refs.filter(Number.isInteger)), tenantId: currentTenant() },
    });
    const found = new Set(rows.map((x) => x.id));
    for (const row of rows) {
      if (row.status === 'retired')
        issues.push({ path: 'pool', message: `retired question ${row.id}` });
    }
    refs
      .filter((r) => !found.has(r))
      .forEach((r) => issues.push({ path: 'pool', message: `unknown question ${r}` }));
    return issues;
  }

  // --- versions ---------------------------------------------------------------------------

  /** Snapshot of the questionnaire as it is now: reuses the latest version when unchanged. */
  async snapshot(questionnaire: Questionnaire): Promise<LoadedVersion> {
    const cached = this.latest.get(String(questionnaire.id));
    if (cached !== undefined) return this.loadVersion(cached);
    const pending = this.snapshots.get(questionnaire.id);
    if (pending) return pending;
    const operation = this.createSnapshot(questionnaire);
    this.snapshots.set(questionnaire.id, operation);
    try {
      return await operation;
    } finally {
      this.snapshots.delete(questionnaire.id);
    }
  }

  private async createSnapshot(questionnaire: Questionnaire): Promise<LoadedVersion> {
    const document = await this.export(questionnaire.id);
    const hash = createHash('sha256').update(JSON.stringify(document)).digest('hex');
    for (let tries = 0; ; tries++) {
      const last = await this.versions.findOne({
        where: { questionnaireId: questionnaire.id },
        order: { version: 'DESC' },
        select: { id: true, version: true, hash: true },
      });
      if (last?.hash === hash) {
        this.latest.set(String(questionnaire.id), last.id);
        return this.loadVersion(last.id);
      }
      try {
        const row = await this.versions.save(
          this.versions.create({
            questionnaireId: questionnaire.id,
            version: (last?.version ?? 0) + 1,
            hash,
            document,
            tenantId: questionnaire.tenantId,
          }),
        );
        this.latest.set(String(questionnaire.id), row.id);
        return this.remember(row);
      } catch (e) {
        if (
          tries >= 2 ||
          !['23505', 'SQLITE_CONSTRAINT', 'SQLITE_CONSTRAINT_UNIQUE'].includes(
            (e as { code?: string }).code ?? '',
          )
        )
          throw e;
      }
    }
  }

  async loadVersion(id: number, manager = this.dataSource.manager): Promise<LoadedVersion> {
    const hit = this.loaded.get(id);
    if (hit) return hit;
    const row = await manager.getRepository(QuestionnaireVersion).findOne({ where: { id } });
    if (!row) throw new NotFoundException(`Questionnaire version ${id} not found`);
    return this.remember(row);
  }

  private remember(row: QuestionnaireVersion): LoadedVersion {
    const byId = new Map(
      row.document.questions.map((q) => [String(q.key), { ...q, id: q.key } as QuestionDefinition]),
    );
    const loaded: LoadedVersion = {
      id: row.id,
      version: row.version,
      questionnaireId: row.questionnaireId,
      document: row.document,
      question: (ref) => byId.get(String(ref)),
    };
    if (this.loaded.size >= VERSION_CACHE_SIZE) this.loaded.delete(this.loaded.keys().next().value);
    this.loaded.set(row.id, loaded);
    return loaded;
  }

  async listVersions(questionnaireId: number) {
    await this.findOne(questionnaireId);
    return this.versions.find({
      where: { questionnaireId },
      select: { id: true, version: true, hash: true, createdAt: true },
      order: { version: 'DESC' },
    });
  }

  async getVersion(questionnaireId: number, version: number): Promise<QuestionnaireVersion> {
    await this.findOne(questionnaireId);
    const row = await this.versions.findOne({ where: { questionnaireId, version } });
    if (!row) throw new NotFoundException(`Version ${version} not found`);
    return row;
  }

  /** Publish: open the questionnaire to respondents and freeze the current content. */
  async publish(id: number) {
    const questionnaire = await this.findOne(id);
    if (questionnaire.status !== 'published') {
      questionnaire.status = 'published';
      await this.questionnaires.save(questionnaire);
      touchContent();
    }
    const { id: versionId, version } = await this.snapshot(questionnaire);
    return { questionnaire, versionId, version };
  }

  /** Draw the random parts of a snapshot and compile it into a session program. */
  buildProgram(doc: QmlDocument, seed: number): Program {
    const pools = Object.fromEntries((doc.pools ?? []).map((p) => [p.key, p.questions]));
    const difficulties = Object.fromEntries(
      doc.questions.map((q) => [String(q.key), String(q.difficulty ?? 'medium')]),
    );
    const irt = Object.fromEntries(
      doc.questions.filter((q) => q.irt).map((q) => [String(q.key), q.irt]),
    );
    return compileFlow(
      expandFlow(flowOf(doc.questionnaire as unknown as FlowSource), {
        rng: createRng(seed),
        pools,
        difficulties,
        irt,
      }),
    );
  }

  private async loadPools(
    ids: number[],
  ): Promise<{ pools: Record<number, number[]>; issues: Issue[] }> {
    const rows = ids.length
      ? await this.pools.find({ where: { id: In(ids), tenantId: currentTenant() } })
      : [];
    const pools = Object.fromEntries(rows.map((p) => [p.id, p.pool ?? []]));
    const issues = ids
      .filter((id) => !(id in pools))
      .map((id) => ({ path: 'pool', message: `unknown question pool ${id}` }));
    return { pools, issues };
  }

  // --- portable documents -----------------------------------------------------------------

  /** Create questions, pools and questionnaire from one portable QML document, atomically. */
  async import(doc: QmlDocument) {
    const issues = validateDocument(this.engine, doc);
    if (!issues.length) {
      doc.questions.forEach((q, i) =>
        issues.push(...dtoIssues(CreateQuestionDto, omit(q, ['key']), `questions[${i}]`)),
      );
      (doc.pools ?? []).forEach((p, i) =>
        issues.push(
          ...dtoIssues(CreateQuestionPoolDto, omit(p, ['key', 'questions']), `pools[${i}]`),
        ),
      );
      issues.push(
        ...dtoIssues(CreateQuestionnaireDto, omit(doc.questionnaire, ['pool']), 'questionnaire'),
      );
    }
    throwIfIssues(issues, 'Invalid QML document');
    touchContent();

    return this.dataSource.transaction(async (m) => {
      const questionIds: Record<string, number> = {};
      for (const { key, ...def } of doc.questions)
        questionIds[String(key)] = (await m.save(m.create(Question, omit(def, META)))).id;
      const poolIdMap: Record<string, number> = {};
      for (const { key, questions, ...meta } of doc.pools ?? [])
        poolIdMap[String(key)] = (
          await m.save(
            m.create(QuestionPool, {
              ...omit(meta, META),
              pool: questions.map((k) => questionIds[String(k)]),
            }),
          )
        ).id;
      const questionnaire = await m.save(
        m.create(Questionnaire, {
          ...omit(doc.questionnaire, [...META, 'status']),
          pool: remapFlow(
            doc.questionnaire.pool ?? [],
            (k) => questionIds[String(k)],
            (k) => poolIdMap[String(k)],
          ),
        }),
      );
      return { questionnaire, questionIds, poolIds: poolIdMap };
    });
  }

  /** Self-contained document (questions and pools included), ready to import elsewhere. */
  async export(id: number): Promise<QmlDocument> {
    const questionnaire = await this.findOne(id);
    const nodes = questionnaire.pool ?? [];
    const tenantId = currentTenant();
    const pools = await this.pools.find({
      where: { id: In(poolIds(nodes)), tenantId },
      order: { id: 'ASC' },
    });
    const ids = new Set([...flowQuestionRefs(nodes)].map(Number));
    pools.forEach((p) => (p.pool ?? []).forEach((q) => ids.add(q)));
    const questions = await this.questions.find({
      where: { id: In([...ids]), tenantId },
      order: { id: 'ASC' },
    });
    return {
      qml: QML_VERSION,
      questionnaire: omit(questionnaire, META) as QmlDocument['questionnaire'],
      questions: questions.map((q) => ({ key: q.id, ...(omit(q, META) as Omit<Question, 'id'>) })),
      pools: pools.map(({ id: key, pool, ...p }) => ({
        key,
        questions: pool ?? [],
        ...omit(p, META),
        name: p.name,
      })),
    };
  }
}
