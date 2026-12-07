import { createHmac } from 'crypto';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

const ROOT = 'root-key';
const USER_SECRET = 'user-token-secret';

const userToken = (sub: string) => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp: Date.now() / 1000 + 60 })}`;
  return `${input}.${createHmac('sha256', USER_SECRET).update(input).digest('base64url')}`;
};

describe('Platform: tenants, versions, attempts, reliability (e2e)', () => {
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());
  const as = (key: string) => ({
    get: (url: string) => http().get(url).set('x-api-key', key),
    post: (url: string) => http().post(url).set('x-api-key', key),
    patch: (url: string) => http().patch(url).set('x-api-key', key),
  });
  const root = as(ROOT);

  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: process.env.E2E_DB_TYPE ?? 'sqljs',
      API_KEY: ROOT,
      USER_TOKEN_SECRET: USER_SECRET,
      MAX_ACTIVE_SESSIONS: '2',
      WEBHOOK_URL: '',
      WEBHOOK_SECRET: '',
    });
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });

  afterAll(() => app.close());
  let questionNumber = 0;

  const mcq = (key: ReturnType<typeof as>, text = `Pick a ${++questionNumber}`) =>
    key
      .post('/questions')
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
      .expect(201)
      .then((r) => r.body.id as number);

  it('isolates tenants and enforces roles', async () => {
    const acme = (await root.post('/tenants').send({ id: 'acme', name: 'Acme' }).expect(201)).body;
    const admin = as(acme.key);
    const reviewerKey = (
      await admin.post('/keys').send({ name: 'r', role: 'reviewer' }).expect(201)
    ).body.key;
    const reviewer = as(reviewerKey);

    const own = await mcq(admin);
    const foreign = await mcq(root);
    await admin.get(`/questions/${own}`).expect(200);
    await admin.get(`/questions/${foreign}`).expect(404);
    expect((await admin.get('/questions').expect(200)).body.map((q) => q.id)).toEqual([own]);

    await reviewer.get(`/questions/${own}`).expect(200);
    await reviewer.post('/questions').send({}).expect(403);
    await admin.get('/tenants').expect(403);
    await as('qml_wrong').get('/questions').expect(401);

    const keys = (await admin.get('/keys').expect(200)).body;
    const reviewerRow = keys.find((k) => k.role === 'reviewer');
    expect(reviewerRow.hash).toBeUndefined();
    await http().delete(`/keys/${reviewerRow.id}`).set('x-api-key', acme.key).expect(200);
    await reviewer.get(`/questions/${own}`).expect(401);
  });

  it('runs sessions on frozen versions and resumes drafts', async () => {
    const q = await mcq(root, 'Version one');
    const questionnaireId = (
      await root
        .post('/questionnaires')
        .send({ name: 'V', type: 'Questionnaire', pool: [{ type: 'question', question: q }] })
        .expect(201)
    ).body.id;
    const first = (await http().post('/sessions').send({ questionnaireId }).expect(201)).body;
    expect(first).toMatchObject({ version: 1, question: { text: 'Version one' } });

    await root
      .patch(`/questions/${q}`)
      .send({
        content: {
          text: 'Version two',
          answers: [
            { id: 'a', answerText: 'A', isCorrect: true },
            { id: 'b', answerText: 'B' },
          ],
        },
      })
      .expect(200);
    const second = (await http().post('/sessions').send({ questionnaireId }).expect(201)).body;
    expect(second).toMatchObject({ version: 2, question: { text: 'Version two' } });

    const token = { 'x-session-token': first.token };
    await http()
      .put(`/sessions/${first.id}/draft`)
      .set(token)
      .send({ userAnswer: 'b' })
      .expect(200);
    const resumed = (await http().get(`/sessions/${first.id}`).set(token).expect(200)).body;
    expect(resumed).toMatchObject({
      draft: { userAnswer: 'b' },
      question: { text: 'Version one' },
    });
    const done = (
      await http()
        .post(`/sessions/${first.id}/answer`)
        .set(token)
        .send({ userAnswer: 'a' })
        .expect(200)
    ).body;
    expect(done.session.status).toBe('completed');
    expect(done.session.draft).toBeUndefined();

    const versions = (await root.get(`/questionnaires/${questionnaireId}/versions`).expect(200))
      .body;
    expect(versions.map((v) => v.version)).toEqual([2, 1]);

    await root.patch(`/questionnaires/${questionnaireId}`).send({ status: 'draft' }).expect(200);
    const blocked = await http().post('/sessions').send({ questionnaireId }).expect(409);
    expect(blocked.body.code).toBe('QUESTIONNAIRE_UNAVAILABLE');
    await root.post('/sessions').send({ questionnaireId }).expect(201); // staff preview
  });

  it('enforces signed users, attempts, retake delay, windows and session caps', async () => {
    const q = await mcq(root);
    const questionnaireId = (
      await root
        .post('/questionnaires')
        .send({
          name: 'Exam',
          type: 'Questionnaire',
          pool: [{ type: 'question', question: q }],
          maxAttempts: 2,
          attemptScoring: 'best',
          passPercentage: 50,
        })
        .expect(201)
    ).body.id;

    const forged = await http()
      .post('/sessions')
      .send({ questionnaireId, userId: 'u1' })
      .expect(403);
    expect(forged.body.code).toBe('USER_TOKEN_REQUIRED');
    await http()
      .post('/sessions')
      .send({ questionnaireId, userToken: userToken('u1').slice(0, -2) + 'xx' })
      .expect(403);

    const start = () =>
      http()
        .post('/sessions')
        .send({ questionnaireId, userToken: userToken('u1') });
    const a = (await start().expect(201)).body;
    expect(a.userId).toBe('u1');
    await http()
      .post(`/sessions/${a.id}/answer`)
      .set('x-session-token', a.token)
      .send({ userAnswer: 'a' })
      .expect(200);
    await start().expect(201);
    expect((await start().expect(409)).body.code).toBe('ATTEMPTS_EXHAUSTED');

    const summary = (await root.get(`/questionnaires/${questionnaireId}/attempts/u1`).expect(200))
      .body;
    expect(summary).toMatchObject({ attempts: 2, remaining: 0, percentage: 100, passed: true });

    await root
      .patch(`/questionnaires/${questionnaireId}`)
      .send({ maxAttempts: null, retakeDelay: 3600 })
      .expect(200);
    expect((await start().expect(409)).body.code).toBe('RETAKE_TOO_SOON');

    await root
      .patch(`/questionnaires/${questionnaireId}`)
      .send({ retakeDelay: null, opensAt: new Date(Date.now() + 3_600_000).toISOString() })
      .expect(200);
    expect((await start().expect(409)).body.code).toBe('QUESTIONNAIRE_NOT_OPEN');

    const closesAt = new Date(Date.now() + 60_000).toISOString();
    await root
      .patch(`/questionnaires/${questionnaireId}`)
      .send({ opensAt: null, closesAt })
      .expect(200);
    const u2 = () =>
      http()
        .post('/sessions')
        .send({ questionnaireId, userToken: userToken('u2') });
    expect((await u2().expect(201)).body.expiresAt).toBe(closesAt);
    await u2().expect(201);
    expect((await u2().expect(429)).body.code).toBe('TOO_MANY_SESSIONS');
  });

  it('replays idempotent requests and rejects key reuse with another body', async () => {
    const q = await mcq(root);
    const questionnaireId = (
      await root
        .post('/questionnaires')
        .send({ name: 'I', type: 'Questionnaire', pool: [{ type: 'question', question: q }] })
        .expect(201)
    ).body.id;
    const send = (body: object) =>
      http().post('/sessions').set('idempotency-key', 'k-1').send(body);
    const first = await send({ questionnaireId }).expect(201);
    const again = await send({ questionnaireId }).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);
    expect((await send({ questionnaireId, seed: 1 }).expect(422)).body.code).toBe(
      'IDEMPOTENCY_MISMATCH',
    );
  });

  it('pages with cursors and exposes metrics, request ids and OpenAPI', async () => {
    const all = (await root.get('/questions?limit=500').expect(200)).body.map((q) => q.id);
    const page1 = (await root.get('/questions?limit=2').expect(200)).body.map((q) => q.id);
    const page2 = (await root.get(`/questions?limit=2&cursor=${page1[1]}`).expect(200)).body.map(
      (q) => q.id,
    );
    expect([...page1, ...page2]).toEqual(all.slice(0, 4));

    const res = await http().get('/health').set('x-request-id', 'trace-123').expect(200);
    expect(res.headers['x-request-id']).toBe('trace-123');
    await http().get('/metrics').expect(401);
    expect((await root.get('/metrics').expect(200)).text).toContain('qml_grade_duration_seconds');
    expect((await http().get('/openapi.json').expect(200)).body.paths['/sessions']).toBeDefined();
    expect((await http().get('/.well-known/jwks.json').expect(200)).body.keys).toHaveLength(2);
  });
});
