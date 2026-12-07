import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { generateKeyPairSync } from 'crypto';
import { decodeJwt, signJwt, verifyJwt } from '../src/common/jwt';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { unzip } from '../src/common/zip-read';
import { DataSource } from 'typeorm';
import { LtiNonce } from '../src/interop/lti/lti-nonce.entity';

describe('Interoperability', () => {
  let app: NestExpressApplication;
  let server: Server;
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const received: { path: string; auth: string; body: any }[] = [];
  let base: string;
  let questionnaireId: number;
  let platformId: number;
  let questionId: number;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/jwks') {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            keys: [
              { ...keys.publicKey.export({ format: 'jwk' }), kid: 'platform-key', alg: 'RS256' },
            ],
          }),
        );
        return;
      }
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        received.push({
          path: req.url,
          auth: String(req.headers.authorization || ''),
          body: raw && req.url !== '/token' ? JSON.parse(raw) : raw,
        });
        res.setHeader('content-type', 'application/json');
        res.end(
          req.url === '/token'
            ? JSON.stringify({ access_token: 'platform-access', expires_in: 300 })
            : '{}',
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      DB_TYPE: process.env.E2E_DB_TYPE ?? 'sqljs',
      API_KEY: 'interop-test',
      OUTBOX_POLL_MS: '50',
      XAPI_ENDPOINT: `${base}/xapi`,
      XAPI_AUTH: 'Basic dGVzdA==',
      PUBLIC_URL: 'http://localhost:3000',
      LTI_STATE_SECRET: 'new-state-secret,old-state-secret',
    });
    const { AppModule } = await import('../src/app.module');
    const { InteropModule } = await import('../src/interop/interop.module');
    const { configureApp } = await import('../src/app.setup');
    const module = await Test.createTestingModule({
      imports: [AppModule, InteropModule],
    }).compile();
    app = configureApp(module.createNestApplication<NestExpressApplication>());
    await app.listen(0);
    const http = request(app.getHttpServer());
    const question = await http
      .post('/questions')
      .set('x-api-key', 'interop-test')
      .send({
        type: 'MCQ',
        content: {
          text: 'Question',
          answers: [
            { id: 'a', answerText: 'A', isCorrect: true },
            { id: 'b', answerText: 'B' },
          ],
        },
      })
      .expect(201);
    questionId = question.body.id;
    const questionnaire = await http
      .post('/questionnaires')
      .set('x-api-key', 'interop-test')
      .send({
        name: 'Course',
        type: 'PathBased',
        passPercentage: 50,
        pool: [{ type: 'question', question: questionId }],
      })
      .expect(201);
    questionnaireId = questionnaire.body.id;
    const platform = await http
      .post('/lti/platforms')
      .set('x-api-key', 'interop-test')
      .send({
        issuer: `${base}/issuer`,
        clientId: 'client',
        authLoginUrl: `${base}/authorize`,
        authTokenUrl: `${base}/token`,
        jwksUrl: `${base}/jwks`,
        deploymentIds: ['deployment'],
        defaultQuestionnaireId: questionnaireId,
      })
      .expect(201);
    platformId = platform.body.id;
  });
  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  it('exports a SCORM package and registration configuration', async () => {
    const http = request(app.getHttpServer());
    const response = await http
      .get(`/questionnaires/${questionnaireId}/scorm`)
      .set('x-api-key', 'interop-test')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const files = unzip(response.body);
    expect(new TextDecoder().decode(files['imsmanifest.xml'])).toContain('adlcp:scormtype="sco"');
    expect(new TextDecoder().decode(files['index.html'])).toContain('LMSInitialize');
    const config = await http.get('/lti/config').expect(200);
    expect(config.body.jwksUrl).toContain('/.well-known/jwks.json');
  });
  it('launches, rejects replay and invalid signatures, and delivers grades and statements', async () => {
    const http = request(app.getHttpServer());
    const login = async () => {
      const response = await http
        .get('/lti/login')
        .query({
          iss: `${base}/issuer`,
          login_hint: 'learner',
          target_link_uri: 'http://localhost:3000/lti/launch',
          client_id: 'client',
        })
        .expect(302);
      return new URL(response.headers.location).searchParams;
    };
    const token = (nonce: string, key = keys.privateKey) => {
      const now = Math.floor(Date.now() / 1000);
      return signJwt(
        {
          iss: `${base}/issuer`,
          aud: 'client',
          sub: 'student',
          nonce,
          iat: now,
          exp: now + 300,
          'https://purl.imsglobal.org/spec/lti/claim/deployment_id': 'deployment',
          'https://purl.imsglobal.org/spec/lti/claim/message_type': 'LtiResourceLinkRequest',
          'https://purl.imsglobal.org/spec/lti/claim/version': '1.3.0',
          'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint': {
            lineitem: `${base}/lineitem?type_id=1`,
            scope: ['https://purl.imsglobal.org/spec/lti-ags/scope/score'],
          },
        },
        key,
        'RS256',
        { kid: 'platform-key' },
      );
    };
    const stored = await login();
    const nonces = app.get(DataSource).getRepository(LtiNonce);
    await nonces.insert([
      { nonce: stored.get('nonce'), expiresAt: new Date(Date.now() + 600000) },
      { nonce: 'expired-nonce', expiresAt: new Date(Date.now() - 60000) },
    ]);
    await http
      .post('/lti/launch')
      .type('form')
      .send({ state: stored.get('state'), id_token: token(stored.get('nonce')) })
      .expect(401);
    expect(await nonces.findOneBy({ nonce: 'expired-nonce' })).toBeNull();
    const params = await login();
    expect(verifyJwt(params.get('state'), 'new-state-secret', 'HS256')).toBeDefined();
    const oldState = signJwt(decodeJwt(params.get('state')).payload, 'old-state-secret', 'HS256');
    const invalidState = signJwt(decodeJwt(params.get('state')).payload, 'unknown-secret', 'HS256');
    await http
      .post('/lti/launch')
      .type('form')
      .send({ state: invalidState, id_token: token(params.get('nonce')) })
      .expect(401);
    await http
      .post('/lti/launch')
      .type('form')
      .send({ state: oldState, id_token: token(params.get('nonce')) })
      .expect(302);
    const fresh = await login();
    const form = { state: fresh.get('state'), id_token: token(fresh.get('nonce')) };
    const launch = await http.post('/lti/launch').type('form').send(form).expect(302);
    await http.post('/lti/launch').type('form').send(form).expect(401);
    const bad = await login();
    await http
      .post('/lti/launch')
      .type('form')
      .send({
        state: bad.get('state'),
        id_token: token(
          bad.get('nonce'),
          generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey,
        ),
      })
      .expect(401);
    const player = new URL(launch.headers.location);
    const sessionId = player.searchParams.get('session');
    await http
      .post(`/sessions/${sessionId}/answer`)
      .set('x-session-token', player.searchParams.get('token'))
      .send({ userAnswer: 'a', step: 0 })
      .expect(200);
    const deadline = Date.now() + 5000;
    while (
      (!received.some((r) => r.path === '/lineitem/scores?type_id=1') ||
        !received.some((r) => r.path === '/xapi/statements')) &&
      Date.now() < deadline
    )
      await new Promise((resolve) => setTimeout(resolve, 50));
    const score = received.find((r) => r.path === '/lineitem/scores?type_id=1');
    expect(score).toMatchObject({
      auth: 'Bearer platform-access',
      body: { userId: 'student', activityProgress: 'Completed', gradingProgress: 'FullyGraded' },
    });
    expect(score.body.scoreGiven).toBe(score.body.scoreMaximum);
    const statements = received.find((r) => r.path === '/xapi/statements');
    expect(statements.auth).toBe('Basic dGVzdA==');
    expect(statements.body.map((s: any) => s.verb.id)).toEqual(
      expect.arrayContaining([
        'http://adlnet.gov/expapi/verbs/answered',
        'http://adlnet.gov/expapi/verbs/completed',
        'http://adlnet.gov/expapi/verbs/passed',
      ]),
    );
    expect(statements.body[0].actor.account.name).toBe(`lti:${platformId}:student`);
  });
});
