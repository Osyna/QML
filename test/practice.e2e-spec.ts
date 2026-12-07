import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { signJwt } from '../src/common/jwt';

const secret = 'practice-user-secret';
const token = (sub: string, tenantId?: string) =>
  signJwt({ sub, ...(tenantId ? { tenantId } : {}) }, secret, 'HS256');

describe('Practice (e2e)', () => {
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: 'sqljs',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
      API_KEY: 'practice-root',
      USER_TOKEN_SECRET: secret,
    });
    const { AppModule } = await import('../src/app.module');
    const { PracticeModule } = await import('../src/practice/practice.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, PracticeModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });
  afterAll(() => app.close());

  it('imports misses, schedules reviews and isolates identities', async () => {
    const root = { 'x-api-key': 'practice-root' };
    const alice = { 'x-qml-user-token': token('alice') };
    const ids: number[] = [];
    for (const text of ['First', 'Second']) {
      const created = await http()
        .post('/questions')
        .set(root)
        .send({
          type: 'MCQ',
          content: {
            text,
            answers: [
              { id: 'a', answerText: 'A', isCorrect: true },
              { id: 'b', answerText: 'B' },
            ],
          },
        })
        .expect(201);
      ids.push(created.body.id);
    }
    const questionnaire = await http()
      .post('/questionnaires')
      .set(root)
      .send({
        name: 'Practice',
        type: 'Questionnaire',
        pool: ids.map((question) => ({ type: 'question', question })),
      })
      .expect(201);
    const session = await http()
      .post('/sessions')
      .send({ questionnaireId: questionnaire.body.id, userToken: token('alice') })
      .expect(201);
    for (let i = 0; i < ids.length; i++)
      await http()
        .post(`/sessions/${session.body.id}/answer`)
        .set('x-session-token', session.body.token)
        .send({ userAnswer: 'b' })
        .expect(200);
    expect((await http().post('/practice/sync').set(alice).expect(201)).body.imported).toBe(2);
    expect((await http().post('/practice/sync').set(alice).expect(201)).body.imported).toBe(0);
    const cards = (await http().get('/practice/next').set(alice).expect(200)).body;
    expect(cards.map((card) => card.questionId).sort()).toEqual([...ids].sort());
    expect(JSON.stringify(cards)).not.toContain('isCorrect');
    const good = await http()
      .post('/practice/answer')
      .set(alice)
      .send({ questionId: ids[0], userAnswer: 'a' })
      .expect(201);
    expect(new Date(good.body.nextDue).getTime()).toBeGreaterThan(Date.now());
    const bad = await http()
      .post('/practice/answer')
      .set(alice)
      .send({ questionId: ids[1], userAnswer: 'b' })
      .expect(201);
    expect(new Date(bad.body.nextDue).getTime()).toBeLessThanOrEqual(Date.now());
    expect(
      (await http().get('/practice/next').set(alice).expect(200)).body.map(
        (card) => card.questionId,
      ),
    ).toEqual([ids[1]]);
    expect(
      (await http().get('/practice/next').set('x-qml-user-token', token('bob')).expect(200)).body,
    ).toEqual([]);
    expect(
      (await http().get('/practice/next?userId=alice').set(root).expect(200)).body,
    ).toHaveLength(1);
    await http().get('/practice/next').set('x-qml-user-token', 'bad').expect(401);
    expect(
      (
        await http()
          .get('/practice/next')
          .set('x-qml-user-token', token('alice', 'another-tenant'))
          .expect(200)
      ).body,
    ).toEqual([]);
  });
});
