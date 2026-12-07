import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

describe('Moderation and peer review', () => {
  let app: NestExpressApplication;
  const root = 'review-root-key';
  const http = () => request(app.getHttpServer());
  const staff = (key = root) => ({
    get: (url: string) => http().get(url).set('x-api-key', key),
    post: (url: string) => http().post(url).set('x-api-key', key),
    put: (url: string) => http().put(url).set('x-api-key', key),
  });
  let reviewers: string[];

  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: process.env.E2E_DB_TYPE ?? 'sqljs',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
      API_KEY: root,
      USER_TOKEN_SECRET: '',
      WEBHOOK_URL: '',
    });
    const { AppModule } = await import('../src/app.module');
    const { ReviewModule } = await import('../src/review/review.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, ReviewModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
    reviewers = [];
    for (let i = 0; i < 3; i++)
      reviewers.push(
        (
          await staff()
            .post('/keys')
            .send({ name: `reviewer ${i}`, role: 'reviewer' })
            .expect(201)
        ).body.key,
      );
  });
  afterAll(() => app.close());

  let questionNumber = 0;

  async function setup(peer = false, disagreement = 2) {
    const question = (
      await staff()
        .post('/questions')
        .send({
          type: 'Free-Text',
          points: 10,
          check: { method: 'Manual' },
          content: { text: `Explain ${questionNumber++}` },
        })
        .expect(201)
    ).body.id;
    const questionnaireId = (
      await staff()
        .post('/questionnaires')
        .send({ name: 'Moderated', type: 'Questionnaire', pool: [{ type: 'question', question }] })
        .expect(201)
    ).body.id;
    await staff()
      .put(`/questionnaires/${questionnaireId}/moderation`)
      .send({
        graders: 2,
        disagreement,
        blind: true,
        peer: { enabled: peer, reviewsPerRespondent: 1, minCompletedSessions: 2 },
      })
      .expect(200);
    return questionnaireId as number;
  }

  async function complete(questionnaireId: number, userId: string) {
    const session = (
      await http()
        .post('/sessions')
        .send({ questionnaireId, userId, metadata: { secret: userId } })
        .expect(201)
    ).body;
    await http()
      .post(`/sessions/${session.id}/answer`)
      .set('x-session-token', session.token)
      .send({ userAnswer: `Response ${userId}` })
      .expect(200);
    return session;
  }

  it('averages independent grades and updates the session', async () => {
    const questionnaireId = await setup();
    const session = await complete(questionnaireId, 'alice');
    const queue = (await staff(reviewers[0]).get('/review/queue').expect(200)).body;
    const item = queue.find(
      (q: { questionnaireId: number }) => q.questionnaireId === questionnaireId,
    );
    expect(item).toBeDefined();
    expect(item.userId).toBeUndefined();
    expect(item.metadata).toBeUndefined();
    expect(item.grades).toBeUndefined();
    const blocked = await http()
      .patch(`/answers/${item.answerId}/review`)
      .set('x-api-key', reviewers[0])
      .send({ score: 6 })
      .expect(409);
    expect(blocked.body.code).toBe('MODERATION_REQUIRED');
    await staff(reviewers[0])
      .post(`/review/answers/${item.answerId}/grades`)
      .send({ score: 6 })
      .expect(201);
    await staff(reviewers[0])
      .post(`/review/answers/${item.answerId}/grades`)
      .send({ score: 7 })
      .expect(409);
    await staff(reviewers[1])
      .post(`/review/answers/${item.answerId}/grades`)
      .send({ score: 8 })
      .expect(201);
    const results = (
      await http()
        .get(`/sessions/${session.id}/results`)
        .set('x-session-token', session.token)
        .expect(200)
    ).body;
    expect(results.totalScore).toBe(7);
  });

  it('finalizes only once when two graders submit concurrently', async () => {
    const questionnaireId = await setup();
    const session = await complete(questionnaireId, 'concurrent');
    const queue = (await staff(reviewers[0]).get('/review/queue').expect(200)).body;
    const item = queue.find(
      (q: { questionnaireId: number }) => q.questionnaireId === questionnaireId,
    );
    const grades = await Promise.all([
      staff(reviewers[0]).post(`/review/answers/${item.answerId}/grades`).send({ score: 6 }),
      staff(reviewers[1]).post(`/review/answers/${item.answerId}/grades`).send({ score: 8 }),
    ]);
    expect(grades.map((r) => r.status)).toEqual([201, 201]);
    const results = (
      await http()
        .get(`/sessions/${session.id}/results`)
        .set('x-session-token', session.token)
        .expect(200)
    ).body;
    expect(results.totalScore).toBe(7);
    await staff(reviewers[2])
      .post(`/review/answers/${item.answerId}/grades`)
      .send({ score: 7 })
      .expect(404);
  });

  it('requires an independent reviewer to resolve a dispute', async () => {
    const questionnaireId = await setup(false, 1);
    await complete(questionnaireId, 'bob');
    const queue = (await staff(reviewers[0]).get('/review/queue').expect(200)).body;
    const item = queue.find(
      (q: { questionnaireId: number }) => q.questionnaireId === questionnaireId,
    );
    await staff(reviewers[0])
      .post(`/review/answers/${item.answerId}/grades`)
      .send({ score: 1 })
      .expect(201);
    await staff(reviewers[1])
      .post(`/review/answers/${item.answerId}/grades`)
      .send({ score: 9 })
      .expect(201);
    expect(
      (await staff(reviewers[2]).get('/review/disputes').expect(200)).body.some(
        (d: { answerId: number }) => d.answerId === item.answerId,
      ),
    ).toBe(true);
    await staff(reviewers[0])
      .post(`/review/answers/${item.answerId}/resolve`)
      .send({ score: 5 })
      .expect(403);
    await staff(reviewers[2])
      .post(`/review/answers/${item.answerId}/resolve`)
      .send({ score: 5 })
      .expect(201);
  });

  it('assigns anonymized answers from another completed session', async () => {
    const questionnaireId = await setup(true);
    const alice = await complete(questionnaireId, 'peer-alice');
    const bob = await complete(questionnaireId, 'peer-bob');
    const assignment = (
      await http()
        .post(`/sessions/${alice.id}/peer-reviews`)
        .set('x-session-token', alice.token)
        .expect(201)
    ).body;
    expect(assignment.userAnswer).toBe('Response peer-bob');
    expect(assignment.userId).toBeUndefined();
    expect(assignment.metadata).toBeUndefined();
    await http()
      .post(`/sessions/${alice.id}/peer-reviews/${assignment.assignmentId}`)
      .set('x-session-token', alice.token)
      .send({ score: 8 })
      .expect(201);
    const results = (
      await http().get(`/sessions/${bob.id}/results`).set('x-session-token', bob.token).expect(200)
    ).body;
    expect(results.totalScore).toBe(8);
  });

  it('does not allocate the same peer review slot twice', async () => {
    const questionnaireId = await setup(true);
    const alice = await complete(questionnaireId, 'slot-alice');
    const bob = await complete(questionnaireId, 'slot-bob');
    const carol = await complete(questionnaireId, 'slot-carol');
    const claims = await Promise.all(
      [alice, bob, carol].map((session) =>
        http().post(`/sessions/${session.id}/peer-reviews`).set('x-session-token', session.token),
      ),
    );
    const responses = claims.filter((r) => r.status === 201).map((r) => r.body.userAnswer);
    expect(responses.length).toBeGreaterThanOrEqual(2);
    expect(new Set(responses).size).toBe(responses.length);
  });

  it('purges peer records authored by or targeting retained sessions', async () => {
    const questionnaireId = await setup(true);
    const alice = await complete(questionnaireId, 'purge-alice');
    const bob = await complete(questionnaireId, 'purge-bob');
    const a = (
      await http()
        .post(`/sessions/${alice.id}/peer-reviews`)
        .set('x-session-token', alice.token)
        .expect(201)
    ).body;
    await http()
      .post(`/sessions/${alice.id}/peer-reviews/${a.assignmentId}`)
      .set('x-session-token', alice.token)
      .send({ score: 8 })
      .expect(201);
    await http()
      .post(`/sessions/${bob.id}/peer-reviews`)
      .set('x-session-token', bob.token)
      .expect(201);
    const { DataSource } = await import('typeorm');
    const { ReviewService } = await import('../src/review/review.service');
    const { ModerationGrade, PeerAssignment } = await import('../src/review/review.entity');
    const db = app.get(DataSource);
    const service = app.get(ReviewService);
    const count = await db.transaction((m) => service.purgeSessions(m, 'default', [alice.id]));
    expect(count).toBeGreaterThanOrEqual(3);
    expect(
      await db
        .getRepository(ModerationGrade)
        .countBy({ tenantId: 'default', peerSessionId: alice.id }),
    ).toBe(0);
    expect(
      await db.getRepository(PeerAssignment).countBy({ tenantId: 'default', sessionId: alice.id }),
    ).toBe(0);
    const assignments = await db
      .getRepository(PeerAssignment)
      .findBy({ tenantId: 'default', sessionId: bob.id });
    expect(assignments).toHaveLength(0);
  });
});
