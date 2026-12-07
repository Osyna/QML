import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { QuestionnaireSession } from '../src/answer/entities/questionnaire-session.entity';
import { Answer } from '../src/answer/entities/answer.entity';
import { SessionState } from '../src/core';

const ROOT = 'bank-root';
const question = (text: string) => ({
  type: 'MCQ',
  status: 'draft',
  tags: ['Algebra'],
  category: 'math',
  content: {
    text,
    answers: [
      { id: 'a', answerText: 'Yes', isCorrect: true },
      { id: 'b', answerText: 'No' },
    ],
  },
});

describe('Question bank (e2e)', () => {
  let app: NestExpressApplication;
  const as = (key: string) => ({
    get: (url: string) => request(app.getHttpServer()).get(url).set('x-api-key', key),
    post: (url: string) => request(app.getHttpServer()).post(url).set('x-api-key', key),
    patch: (url: string) => request(app.getHttpServer()).patch(url).set('x-api-key', key),
  });
  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: 'sqljs',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
      API_KEY: ROOT,
    });
    const { AppModule } = await import('../src/app.module');
    const { BankModule } = await import('../src/bank/bank.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, BankModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });
  afterAll(async () => {
    await app.close();
  });

  it('searches, detects duplicates, and enforces the review workflow', async () => {
    const root = as(ROOT);
    const tenant = (await root.post('/tenants').send({ id: 'bank', name: 'Bank' }).expect(201))
      .body;
    const admin = as(tenant.key);
    const author = as(
      (await admin.post('/keys').send({ name: 'author', role: 'author' }).expect(201)).body.key,
    );
    const reviewer = as(
      (await admin.post('/keys').send({ name: 'reviewer', role: 'reviewer' }).expect(201)).body.key,
    );
    const body = question('Solve this long algebra equation for x and explain each step');
    const first = (await author.post('/questions').send(body).expect(201)).body;
    expect(
      (
        await author.get('/questions?q=algebra%20equation&tags=algebra&status=draft').expect(200)
      ).body.map((q: { id: number }) => q.id),
    ).toContain(first.id);
    await author.post('/questions').send(body).expect(409);
    await author.post('/questions?allowDuplicate=true').send(body).expect(201);
    const near = (
      await author
        .post('/questions')
        .send(question('Solve this long algebra equation for x and explain every step'))
        .expect(201)
    ).body;
    expect(near.duplicates.some((d: { id: number }) => d.id === first.id)).toBe(true);
    expect(
      (await author.get(`/questions/${first.id}/duplicates`).expect(200)).body.length,
    ).toBeGreaterThan(0);
    await reviewer.post(`/questions/${first.id}/status`).send({ status: 'in-review' }).expect(403);
    await author
      .post(`/questions/${first.id}/status`)
      .send({ status: 'in-review', note: 'ready' })
      .expect(201);
    await author.post(`/questions/${first.id}/status`).send({ status: 'approved' }).expect(403);
    await reviewer.post(`/questions/${first.id}/status`).send({ status: 'approved' }).expect(201);
    expect(
      (await reviewer.get(`/questions/${first.id}/history`).expect(200)).body.map(
        (h: { toStatus: string }) => h.toStatus,
      ),
    ).toEqual(['in-review', 'approved']);
  });

  it('reports reuse and calibrates item difficulty from completed sessions', async () => {
    const root = as(ROOT);
    const ids: number[] = [];
    for (const text of [
      'Easy calibration item',
      'Hard calibration item',
      'Third calibration item',
    ]) {
      ids.push(
        (
          await root
            .post('/questions')
            .send({ ...question(text), status: 'approved' })
            .expect(201)
        ).body.id,
      );
    }
    const pool = (
      await root.post('/question-pools').send({ name: 'Calibration', pool: ids }).expect(201)
    ).body.id;
    const questionnaireId = (
      await root
        .post('/questionnaires')
        .send({ name: 'Calibration', type: 'Questionnaire', pool: [{ type: 'pool', pool }] })
        .expect(201)
    ).body.id;
    const db = app.get(DataSource);
    const sessions = db.getRepository(QuestionnaireSession);
    const answers = db.getRepository(Answer);
    for (let i = 0; i < 200; i++) {
      const correct = [i % 10 < 8, i % 10 < 3, i % 10 < 5];
      const session = await sessions.save(
        sessions.create({
          tenantId: 'default',
          questionnaireId,
          versionId: 1,
          tokenHash: String(i).padStart(64, '0'),
          seed: i,
          state: {} as SessionState,
          status: 'completed',
          totalScore: correct.filter(Boolean).length,
          maxScore: 3,
        }),
      );
      await answers.save(
        ids.map((questionId, index) =>
          answers.create({
            tenantId: 'default',
            questionId,
            questionnaireId,
            sessionId: session.id,
            score: Number(correct[index]),
            timeSpent: 10,
            validationResult: {
              outcome: correct[index] ? 'correct' : 'incorrect',
              isCorrect: correct[index],
              score: Number(correct[index]),
              maxScore: 1,
              percentage: Number(correct[index]) * 100,
              feedback: '',
              hintCost: 0,
            },
          }),
        ),
      );
    }
    const stats = (await root.get(`/questions/${ids[0]}/stats`).expect(200)).body;
    expect(stats).toMatchObject({ answersCount: 200, pValue: 0.8, averageTime: 10 });
    expect(stats.questionnaires.some((q: { id: number }) => q.id === questionnaireId)).toBe(true);
    const result = (await root.post(`/question-pools/${pool}/calibrate`).send({}).expect(201)).body;
    expect(result.skipped).toEqual([]);
    expect(result.items[0].irt.b).toBeLessThan(result.items[1].irt.b);
  });
});
