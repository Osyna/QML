import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

describe('Certificates and authoring', () => {
  let app: NestExpressApplication;
  let server: Server;
  const http = () => request(app.getHttpServer());
  const admin = () => http().post('/questions/generate').set('x-api-key', 'test-key');
  let generationCalls = 0;
  let rejectSchema = false;
  let dispute = false;
  const formats: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        const body = JSON.parse(raw);
        formats.push(body.response_format.type);
        if (rejectSchema && body.response_format.type === 'json_schema') {
          res.writeHead(400).end();
          return;
        }
        const checking = body.messages[0].content.startsWith('Answer this question independently');
        const value = checking
          ? { answer: dispute ? 'b' : 'a' }
          : {
              questions:
                generationCalls++ % 2 === 0
                  ? [
                      {
                        type: 'MCQ',
                        content: {
                          text: 'Pick one',
                          answers: [
                            { id: 'a', answerText: 'A', isCorrect: true },
                            { id: 'b', answerText: 'B' },
                          ],
                        },
                        extra: 'discard',
                      },
                      { type: 'MCQ', content: { text: 'Invalid', answers: [] } },
                    ]
                  : [],
            };
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] }));
      });
    }).listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    Object.assign(process.env, {
      DB_TYPE: process.env.E2E_DB_TYPE ?? 'sqljs',
      API_KEY: 'test-key',
      AI_API_KEY: 'fake',
      AI_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    });
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');
    const { CertificatesModule } = await import('../src/certificates/certificates.module');
    const { AuthoringModule } = await import('../src/authoring/authoring.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, CertificatesModule, AuthoringModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('validates generated questions and saves only accepted ones', async () => {
    const result = await admin().send({ topic: 'Testing', count: 2, save: true }).expect(201);
    expect(result.body.questions).toHaveLength(1);
    expect(result.body.questions[0].id).toBeDefined();
    expect(result.body.questions[0].extra).toBeUndefined();
    expect(result.body.rejected).toHaveLength(1);
    expect(result.body.rejected[0].issues.length).toBeGreaterThan(0);
    await http()
      .get(`/questions/${result.body.questions[0].id}`)
      .set('x-api-key', 'test-key')
      .expect(200);
  });
  it('falls back from schema rejection and rejects disputed answer keys', async () => {
    rejectSchema = true;
    dispute = true;
    generationCalls = 0;
    formats.length = 0;
    const result = await admin()
      .send({ topic: 'Testing', count: 1, types: ['MCQ'], save: true })
      .expect(201);
    expect(result.body.questions).toHaveLength(0);
    expect(
      result.body.rejected.some((r: any) =>
        r.issues.some((i: any) => i.message === 'answer key disputed'),
      ),
    ).toBe(true);
    expect(formats).toContain('json_schema');
    expect(formats).toContain('json_object');
    rejectSchema = false;
    dispute = false;
  });
  it('rejects unsupported generation types with the supported types', async () => {
    const result = await admin()
      .send({ topic: 'Testing', count: 1, types: ['Hotspot'] })
      .expect(400);
    expect(result.body.message).toContain('MCQ, Dropdown, Free-Text, Numeric, Yes-No');
    const unknown = await admin()
      .send({ topic: 'Testing', count: 1, types: ['unknown'] })
      .expect(400);
    expect(unknown.body.message).toContain('MCQ, Dropdown, Free-Text, Numeric, Yes-No');
  });

  it('issues and verifies passed sessions and rejects failed or unauthorized requests', async () => {
    const q = (
      await http()
        .post('/questions')
        .set('x-api-key', 'test-key')
        .send({
          type: 'MCQ',
          content: {
            text: 'Pick',
            answers: [
              { id: 'a', answerText: 'A', isCorrect: true },
              { id: 'b', answerText: 'B' },
            ],
          },
        })
        .expect(201)
    ).body;
    const quiz = (
      await http()
        .post('/questionnaires')
        .set('x-api-key', 'test-key')
        .send({
          name: 'Test',
          type: 'Questionnaire',
          pool: [{ type: 'question', question: q.id }],
          passPercentage: 50,
        })
        .expect(201)
    ).body;
    const start = async () =>
      (
        await http()
          .post('/sessions')
          .send({ questionnaireId: quiz.id, userId: 'learner' })
          .expect(201)
      ).body;
    const passed = await start();
    await http()
      .post(`/sessions/${passed.id}/answer`)
      .set('x-session-token', passed.token)
      .send({ userAnswer: 'a' })
      .expect(200);
    await http()
      .get(`/sessions/${passed.id}/certificate`)
      .set('x-session-token', 'wrong')
      .expect(403);
    const issued = (
      await http()
        .get(`/sessions/${passed.id}/certificate`)
        .set('x-session-token', passed.token)
        .expect(200)
    ).body;
    expect(
      (await http().post('/certificates/verify').send({ jwt: issued.jwt }).expect(200)).body.valid,
    ).toBe(true);
    const parts = issued.jwt.split('.');
    parts[1] = Buffer.from('{}').toString('base64url');
    expect(
      (
        await http()
          .post('/certificates/verify')
          .send({ jwt: parts.join('.') })
          .expect(200)
      ).body.valid,
    ).toBe(false);
    expect((await http().get(`/certificates/${passed.id}`).expect(200)).body.valid).toBe(true);
    const failed = await start();
    await http()
      .post(`/sessions/${failed.id}/answer`)
      .set('x-session-token', failed.token)
      .send({ userAnswer: 'b' })
      .expect(200);
    await http()
      .get(`/sessions/${failed.id}/certificate`)
      .set('x-session-token', failed.token)
      .expect(409);
  });
});
