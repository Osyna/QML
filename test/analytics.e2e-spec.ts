import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

describe('Analytics (e2e)', () => {
  let app: NestExpressApplication;
  const key = 'analytics-root';
  const http = () => request(app.getHttpServer());
  const admin = (method: 'get' | 'post', url: string) => http()[method](url).set('x-api-key', key);

  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: process.env.E2E_DB_TYPE ?? 'sqljs',
      API_KEY: key,
    });
    const { AppModule } = await import('../src/app.module');
    const { AnalyticsModule } = await import('../src/analytics/analytics.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, AnalyticsModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('calculates scores and NPS, splits metadata, quotes CSV and isolates tenants', async () => {
    const mcq = (
      await admin('post', '/questions')
        .send({
          type: 'MCQ',
          content: {
            text: 'Pick',
            answers: [
              { id: 'yes', answerText: 'Yes', isCorrect: true },
              { id: 'no', answerText: 'No' },
            ],
          },
        })
        .expect(201)
    ).body.id;
    const nps = (
      await admin('post', '/questions')
        .send({ type: 'NPS', content: { text: 'Recommend?' } })
        .expect(201)
    ).body.id;
    const id = (
      await admin('post', '/questionnaires')
        .send({
          name: 'Report',
          type: 'Questionnaire',
          pool: [
            { type: 'question', question: mcq },
            { type: 'question', question: nps },
          ],
        })
        .expect(201)
    ).body.id;
    for (const [choice, rating, group] of [
      ['yes', 10, 'a'],
      ['no', 5, 'b'],
      ['yes', 8, 'a'],
    ] as const) {
      const s = (
        await admin('post', '/sessions')
          .send({ questionnaireId: id, userId: 'a,"b', metadata: { group } })
          .expect(201)
      ).body;
      for (const userAnswer of [choice, rating]) {
        await http()
          .post(`/sessions/${s.id}/answer`)
          .set('x-session-token', s.token)
          .send({ userAnswer })
          .expect(200);
      }
    }
    const analytics = (await admin('get', `/questionnaires/${id}/analytics`).expect(200)).body;
    expect(analytics.questions.find((q: any) => q.questionId === mcq).pValue).toBeCloseTo(2 / 3);
    const report = (
      await admin('get', `/questionnaires/${id}/report?by=metadata.group`).expect(200)
    ).body;
    expect(report.questions.find((q: any) => q.questionId === nps).nps).toMatchObject({
      score: 0,
      promoters: 1,
      detractors: 1,
      passives: 1,
    });
    expect(report.groups.a.questions.find((q: any) => q.questionId === nps).nps.score).toBe(50);
    const csv = await admin('get', `/questionnaires/${id}/report?format=csv`).expect(200);
    expect(csv.headers['content-disposition']).toContain('attachment');
    expect(csv.text).toContain('"a,""b"');
    const tenant = (
      await admin('post', '/tenants').send({ id: 'other', name: 'Other' }).expect(201)
    ).body;
    await http().get(`/questionnaires/${id}/analytics`).set('x-api-key', tenant.key).expect(404);
    await http().get(`/questionnaires/${id}/report`).set('x-api-key', tenant.key).expect(404);
  });
});
