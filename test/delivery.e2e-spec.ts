import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { QuestionnaireSession } from '../src/answer/entities/questionnaire-session.entity';
import { QuestionnaireSessionService } from '../src/answer/questionnaire-session.service';
import { SessionStep } from '../src/answer/entities/session-step.entity';
import { SessionQuota } from '../src/answer/entities/session-quota.entity';
import { SessionIntegrityEvent } from '../src/answer/entities/session-integrity-event.entity';
import { Answer } from '../src/answer/entities/answer.entity';

describe('Delivery (e2e)', () => {
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());
  const staff = (req: request.Test) => req.set('x-api-key', 'delivery-root');

  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: process.env.E2E_DB_TYPE ?? 'sqljs',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
      API_KEY: 'delivery-root',
      WEBHOOK_URL: '',
      RATE_LIMIT: '10000',
      SESSION_RATE_LIMIT: '10000',
    });
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });
  afterAll(async () => app.close());

  const question = async (text: string) =>
    (
      await staff(http().post('/questions'))
        .send({
          type: 'MCQ',
          content: {
            text,
            answers: [
              { id: 'a', answerText: 'Apple', isCorrect: true },
              { id: 'b', answerText: 'Banana' },
            ],
          },
        })
        .expect(201)
    ).body.id as number;

  it('starts and completes concurrent sessions without losing or duplicating results', async () => {
    const id = await question('Concurrent delivery');
    const questionnaireId = (
      await staff(http().post('/questionnaires'))
        .send({
          name: 'Concurrent',
          type: 'Questionnaire',
          pool: [{ type: 'question', question: id }],
        })
        .expect(201)
    ).body.id;
    const sessions = await Promise.all(
      Array.from({ length: 40 }, async () => {
        const session = (await http().post('/sessions').send({ questionnaireId }).expect(201)).body;
        const headers = { 'x-session-token': session.token };
        await http()
          .post(`/sessions/${session.id}/answer`)
          .set(headers)
          .send({ userAnswer: 'a' })
          .expect(200);
        const results = (
          await http().get(`/sessions/${session.id}/results`).set(headers).expect(200)
        ).body;
        expect(results).toMatchObject({ status: 'completed', totalQuestions: 1, totalScore: 1 });
        return session.id;
      }),
    );
    expect(new Set(sessions).size).toBe(40);
    const versions = (
      await staff(http().get(`/questionnaires/${questionnaireId}/versions`)).expect(200)
    ).body;
    expect(versions).toHaveLength(1);
  }, 30000);

  it('stores fixed-size session position and preserves results and analytics', async () => {
    const id = await question('Choose fifty');
    const questionnaireId = (
      await staff(http().post('/questionnaires'))
        .send({
          name: 'Fifty',
          type: 'Questionnaire',
          pool: Array.from({ length: 50 }, () => ({ type: 'question', question: id })),
        })
        .expect(201)
    ).body.id;
    const session = (await http().post('/sessions').send({ questionnaireId }).expect(201)).body;
    const repo = app.get(DataSource).getRepository(QuestionnaireSession);
    const initial = JSON.stringify((await repo.findOneByOrFail({ id: session.id })).state).length;
    for (let step = 0; step < 50; step++) {
      await http()
        .post(`/sessions/${session.id}/answer`)
        .set('x-session-token', session.token)
        .send({ userAnswer: 'a', step })
        .expect(200);
    }
    const saved = await repo.findOneByOrFail({ id: session.id });
    expect(JSON.stringify(saved.state).length).toBeLessThan(initial + 200);
    const result = (
      await http()
        .get(`/sessions/${session.id}/results`)
        .set('x-session-token', session.token)
        .expect(200)
    ).body;
    expect(result.results).toHaveLength(50);
    expect(result.totalScore).toBe(50);
    const analytics = (
      await staff(http().get(`/questionnaires/${questionnaireId}/analytics`)).expect(200)
    ).body;
    expect(analytics.totals.sessionsCompleted).toBe(1);
  });

  it('pipes option labels, localizes grading, enforces quota and device lock', async () => {
    const first = await question('Choose');
    const second = await question('You chose {{labels.' + first + '}}');
    const questionnaireId = (
      await staff(http().post('/questionnaires'))
        .send({
          name: 'Quota',
          type: 'Questionnaire',
          pool: [
            { type: 'question', question: first },
            { type: 'question', question: second },
          ],
          quotas: [{ name: 'all', limit: 1 }],
          proctoring: { lockDevice: true, recordEvents: true },
        })
        .expect(201)
    ).body.id;
    const session = (
      await http().post('/sessions').send({ questionnaireId, locale: 'fr' }).expect(201)
    ).body;
    const headers = { 'x-session-token': session.token, 'x-qml-device': 'device-one' };
    await http()
      .post(`/sessions/${session.id}/events`)
      .set(headers)
      .send({ events: [{ type: 'blur', at: '2026-01-01T00:00:00.000Z' }] })
      .expect(204);
    await http()
      .get(`/sessions/${session.id}`)
      .set({ ...headers, 'x-qml-device': 'device-two' })
      .expect(403);
    const firstAnswer = (
      await http()
        .post(`/sessions/${session.id}/answer`)
        .set(headers)
        .send({ userAnswer: 'a' })
        .expect(200)
    ).body;
    expect(firstAnswer.session.question.text).toBe('You chose Apple');
    expect(firstAnswer.result.feedback).toBe('Bonne réponse');
    await http()
      .post(`/sessions/${session.id}/answer`)
      .set(headers)
      .send({ userAnswer: 'a' })
      .expect(200);
    expect((await http().post('/sessions').send({ questionnaireId }).expect(409)).body.code).toBe(
      'QUOTA_FULL',
    );
    const timeline = (await staff(http().get(`/sessions/${session.id}/integrity`)).expect(200))
      .body;
    expect(timeline.map((e: { type: string }) => e.type)).toEqual(
      expect.arrayContaining(['blur', 'device-change', 'answer']),
    );
    const dataSource = app.get(DataSource);
    const service = app.get(QuestionnaireSessionService);
    const where = { tenantId: 'default', sessionId: session.id };
    expect(await service.purgeSessions(dataSource.manager, 'other-tenant', [session.id])).toBe(0);
    expect(await service.purgeSessions(dataSource.manager, 'default', [session.id])).toBe(5);
    for (const entity of [SessionStep, SessionQuota, SessionIntegrityEvent]) {
      expect(await dataSource.manager.count(entity, { where })).toBe(0);
    }
    expect(
      await dataSource.manager.count(QuestionnaireSession, {
        where: { tenantId: 'default', id: session.id },
      }),
    ).toBe(1);
    expect(await dataSource.manager.count(Answer, { where })).toBe(2);
  });

  it('routes using quota fullness after another group fills a quota', async () => {
    const yes = await question('Quota is full');
    const no = await question('Quota is open');
    const questionnaireId = (
      await staff(http().post('/questionnaires'))
        .send({
          name: 'Routing',
          type: 'PathBased',
          quotas: [{ name: 'groupA', limit: 1, when: "metadata.group == 'a'" }],
          pool: [
            {
              type: 'if',
              when: 'quotas.groupA.full',
              then: { type: 'question', question: yes },
              else: { type: 'question', question: no },
            },
          ],
        })
        .expect(201)
    ).body.id;
    const first = (
      await http()
        .post('/sessions')
        .send({ questionnaireId, metadata: { group: 'a' } })
        .expect(201)
    ).body;
    expect(first.question.text).toBe('Quota is open');
    await http()
      .post(`/sessions/${first.id}/answer`)
      .set('x-session-token', first.token)
      .send({ userAnswer: 'a' })
      .expect(200);
    const other = (
      await http()
        .post('/sessions')
        .send({ questionnaireId, metadata: { group: 'b' } })
        .expect(201)
    ).body;
    expect(other.question.text).toBe('Quota is full');
    expect(
      (
        await http()
          .post('/sessions')
          .send({ questionnaireId, metadata: { group: 'a' } })
          .expect(409)
      ).body.code,
    ).toBe('QUOTA_FULL');
  });

  it('updates the stored step and session totals after manual review', async () => {
    const essay = (
      await staff(http().post('/questions'))
        .send({
          type: 'Free-Text',
          points: 3,
          check: { method: 'Manual' },
          content: { text: 'Why?' },
        })
        .expect(201)
    ).body.id;
    const questionnaireId = (
      await staff(http().post('/questionnaires'))
        .send({
          name: 'Manual',
          type: 'Questionnaire',
          pool: [{ type: 'question', question: essay }],
        })
        .expect(201)
    ).body.id;
    const session = (await http().post('/sessions').send({ questionnaireId }).expect(201)).body;
    await http()
      .post(`/sessions/${session.id}/answer`)
      .set('x-session-token', session.token)
      .send({ userAnswer: 'because' })
      .expect(200);
    const queue = (
      await staff(http().get(`/answers?sessionId=${session.id}&outcome=pending`)).expect(200)
    ).body;
    await staff(http().patch(`/answers/${queue[0].id}/review`))
      .send({ score: 3 })
      .expect(200);
    const result = (
      await http()
        .get(`/sessions/${session.id}/results`)
        .set('x-session-token', session.token)
        .expect(200)
    ).body;
    expect(result).toMatchObject({
      totalScore: 3,
      pendingReview: 0,
      results: [{ validationResult: { score: 3 } }],
    });
  });

  it('rejects retired questions and invalid quota expressions', async () => {
    const id = await question('Retired');
    await staff(http().post(`/questions/${id}/status`))
      .send({ status: 'retired' })
      .expect(201);
    const flow = {
      name: 'Validation',
      type: 'Questionnaire',
      pool: [{ type: 'question', question: id }],
    };
    const retired = (await staff(http().post('/questionnaires/validate')).send(flow).expect(200))
      .body;
    expect(retired.valid).toBe(false);
    expect(retired.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('retired') }),
      ]),
    );
    const invalid = (
      await staff(http().post('/questionnaires/validate'))
        .send({
          ...flow,
          quotas: [{ name: 'a', limit: 1, when: 'metadata.(' }],
        })
        .expect(200)
    ).body;
    expect(invalid.valid).toBe(false);
  });
});
