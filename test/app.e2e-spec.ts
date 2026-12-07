import { createHmac } from 'crypto';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

const API_KEY = 'test-key';
const SECRET = 'hook-secret-0123456789';

describe('QML API (e2e)', () => {
  let app: NestExpressApplication;
  let hookServer: Server;
  const hooks: { event: string; body: any; signature: string }[] = [];
  const http = () => request(app.getHttpServer());
  const admin = (method: 'get' | 'post' | 'patch', url: string) =>
    http()[method](url).set('x-api-key', API_KEY);

  beforeAll(async () => {
    hookServer = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        hooks.push({
          event: String(req.headers['x-qml-event']),
          body: JSON.parse(raw),
          signature: String(req.headers['x-qml-signature']),
        });
        expect(req.headers['x-qml-signature']).toBe(
          `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`,
        );
        res.end('ok');
      });
    }).listen(0);
    Object.assign(process.env, {
      DB_TYPE: process.env.E2E_DB_TYPE ?? 'sqljs',
      API_KEY,
      WEBHOOK_URL: `http://127.0.0.1:${(hookServer.address() as AddressInfo).port}/hook`,
      WEBHOOK_SECRET: SECRET,
      OUTBOX_POLL_MS: '50',
    });
    // Imported after the env is set: ConfigModule snapshots it when app.module loads.
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });

  afterAll(async () => {
    await app.close();
    hookServer.close();
  });

  const createQuestion = async (body: object) =>
    (await admin('post', '/questions').send(body).expect(201)).body.id as number;

  it('migrations create exactly the schema the entities describe', async () => {
    const pending = await app.get(DataSource).driver.createSchemaBuilder().log();
    expect(pending.upQueries.map((q) => q.query)).toEqual([]);
  });

  it('exposes health and the question type catalog publicly', async () => {
    await http().get('/health').expect(200, { status: 'ok', qml: '1.0', ai: false });
    const types = (await http().get('/question-types').expect(200)).body.map((t) => t.type);
    expect(types).toEqual(
      expect.arrayContaining(['MCQ', 'Hotspot', 'NPS', 'Matrix', 'File-Upload', 'Statement']),
    );
  });

  it('protects authoring with the API key and validates definitions', async () => {
    await http()
      .post('/questions')
      .send({ type: 'MCQ', content: { text: 'x' } })
      .expect(401);
    const res = await admin('post', '/questions')
      .send({ type: 'MCQ', content: { text: 'x', answers: [{ answerText: 'only' }] } })
      .expect(400);
    expect(res.body).toMatchObject({
      code: 'INVALID_DEFINITION',
      issues: [{ path: 'content.answers' }],
    });
    await admin('get', '/questions/abc').expect(400);
  });

  describe('a branching questionnaire', () => {
    let questionnaireId: number;
    let mcq: number, capital: number, essay: number, nps: number;

    beforeAll(async () => {
      mcq = await createQuestion({
        type: 'MCQ',
        content: {
          text: 'Pick a track',
          answers: [
            { id: 'geo', answerText: 'Geography', isCorrect: true },
            { id: 'art', answerText: 'Art' },
          ],
        },
      });
      capital = await createQuestion({
        type: 'Free-Text',
        points: 2,
        autoHints: true,
        content: {
          text: 'Capital of France?',
          answers: [{ answerText: 'Paris' }],
          hints: [{ hintText: 'Eiffel', cost: 0.5 }],
        },
      });
      essay = await createQuestion({
        type: 'Free-Text',
        points: 3,
        check: { method: 'Manual' },
        content: { text: 'Why?' },
      });
      nps = await createQuestion({ type: 'NPS', content: { text: 'Recommend us?' } });
      const pool = (
        await admin('post', '/question-pools')
          .send({ name: 'essays', pool: [essay] })
          .expect(201)
      ).body.id;

      const flow = [
        {
          type: 'path',
          question: mcq,
          answers: {
            geo: { type: 'question', question: capital },
            art: { type: 'goto', gotoLabel: 'feedback' },
          },
        },
        { type: 'pool', pool, pick: 1 },
        { type: 'question', question: nps, label: 'feedback' },
      ];
      const broken = await admin('post', '/questionnaires/validate')
        .send({
          name: 'x',
          type: 'PathBased',
          pool: [
            ...flow,
            { type: 'goto', gotoLabel: 'nowhere' },
            { type: 'question', question: 999 },
          ],
        })
        .expect(200);
      expect(broken.body.issues.map((i) => i.message)).toEqual([
        'unknown label "nowhere"',
        'unknown question 999',
      ]);

      questionnaireId = (
        await admin('post', '/questionnaires')
          .send({
            name: 'Geo',
            type: 'PathBased',
            pool: flow,
            passPercentage: 50,
            passText: 'Well done',
          })
          .expect(201)
      ).body.id;
    });

    it('runs step by step with tokens, hints, branching and results', async () => {
      const started = (
        await http()
          .post('/sessions')
          .send({ questionnaireId, userId: 'u1', metadata: { course: 'c1' } })
          .expect(201)
      ).body;
      const token = started.token;
      expect(started.question).toMatchObject({ id: mcq, options: [{ id: 'geo' }, { id: 'art' }] });
      expect(JSON.stringify(started.question)).not.toContain('isCorrect');
      await http().get(`/sessions/${started.id}`).expect(403);
      const as = (method: 'get' | 'post', url: string) =>
        http()[method](url).set('x-session-token', token);

      await as('post', `/sessions/${started.id}/answer`).send({ userAnswer: 'nope' }).expect(400);
      const step1 = (
        await as('post', `/sessions/${started.id}/answer`)
          .send({ userAnswer: 'geo', step: 0 })
          .expect(200)
      ).body;
      expect(step1.session.question.id).toBe(capital);

      const [a, b] = await Promise.all([
        as('post', `/sessions/${started.id}/answer`).send({
          userAnswer: 'Lyon',
          step: 1,
          attempt: 0,
        }),
        as('post', `/sessions/${started.id}/answer`).send({
          userAnswer: 'Lyon',
          step: 1,
          attempt: 0,
        }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const retry = [a, b].find((r) => r.status === 200).body;
      expect(retry).toMatchObject({
        retry: true,
        hint: { text: 'Eiffel' },
        session: { step: 1, question: { hints: [{ text: 'Eiffel' }] } },
      });

      const step2 = (
        await as('post', `/sessions/${started.id}/answer`).send({ userAnswer: 'paris' }).expect(200)
      ).body;
      expect(step2.result).toMatchObject({ outcome: 'correct', score: 1.5 });
      expect(step2.session.question.id).toBe(essay);
      await as('post', `/sessions/${started.id}/answer`)
        .send({ userAnswer: 'Because.' })
        .expect(200);
      await as('get', `/sessions/${started.id}/results`).expect(409);
      const last = (
        await as('post', `/sessions/${started.id}/answer`).send({ userAnswer: 9 }).expect(200)
      ).body;
      expect(last.session.status).toBe('completed');
      expect(last.session.question).toBeUndefined();

      const results = (await as('get', `/sessions/${started.id}/results`).expect(200)).body;
      expect(results).toMatchObject({
        totalScore: 2.5,
        maxScore: 6,
        passed: null,
        pendingReview: 1,
        metadata: { course: 'c1' },
      });
      expect(results.results[1]).toMatchObject({ questionId: capital, correctAnswer: 'Paris' });

      const queue = (
        await admin('get', `/answers?outcome=pending&sessionId=${started.id}`).expect(200)
      ).body;
      expect(queue).toHaveLength(1);
      await admin('patch', `/answers/${queue[0].id}/review`).send({ score: 4 }).expect(400);
      await admin('patch', `/answers/${queue[0].id}/review`)
        .send({ score: 3, feedback: 'Great' })
        .expect(200);
      const reviewed = (await as('get', `/sessions/${started.id}/results`).expect(200)).body;
      expect(reviewed).toMatchObject({
        totalScore: 5.5,
        passed: true,
        pendingReview: 0,
        message: 'Well done',
      });

      await new Promise((r) => setTimeout(r, 200));
      expect(hooks.map((h) => h.event)).toEqual(
        expect.arrayContaining(['session.completed', 'answer.reviewed']),
      );
      expect(hooks.find((h) => h.event === 'session.completed').body.data).toMatchObject({
        sessionId: started.id,
        userId: 'u1',
      });
    });

    it('replays batch submissions along the path', async () => {
      const { id, token } = (await http().post('/sessions').send({ questionnaireId }).expect(201))
        .body;
      const res = await http()
        .post(`/sessions/${id}/submit`)
        .set('x-session-token', token)
        .send({
          answers: [
            { questionId: mcq, userAnswer: 'art' },
            { questionId: capital, userAnswer: 'Paris' },
            { questionId: nps, userAnswer: 2 },
          ],
        })
        .expect(200);
      expect(res.body.results.map((r) => r.questionId)).toEqual([mcq, nps]);
      expect(res.body).toMatchObject({
        status: 'completed',
        totalScore: 0,
        maxScore: 1,
        passed: false,
      });
      await http()
        .post(`/sessions/${id}/answer`)
        .set('x-session-token', token)
        .send({ userAnswer: 1 })
        .expect(409);
      const listed = (
        await admin('get', `/sessions?questionnaireId=${questionnaireId}&status=completed`).expect(
          200,
        )
      ).body;
      expect(listed.length).toBeGreaterThanOrEqual(2);
      expect(listed[0].state).toBeUndefined();
    });

    it('exports and re-imports a questionnaire as one portable document', async () => {
      const doc = (await admin('get', `/questionnaires/${questionnaireId}/export`).expect(200))
        .body;
      expect(doc.questions).toHaveLength(4);
      const imported = (await admin('post', '/questionnaires/import').send(doc).expect(201)).body;
      expect(Object.keys(imported.questionIds)).toHaveLength(4);
      expect(imported.questionnaire.pool[0].question).toBe(imported.questionIds[String(mcq)]);
      const bad = await admin('post', '/questionnaires/import')
        .send({ ...doc, questions: doc.questions.slice(1) })
        .expect(400);
      expect(bad.body.issues.some((i) => i.message.includes('unknown question key'))).toBe(true);
    });
  });
});
