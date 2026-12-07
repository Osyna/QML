import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createHmac, createPublicKey } from 'crypto';
import { createServer } from 'http';
import { signJwt, verifyJwt } from '../src/common/jwt';
import { KeysService } from '../src/common/keys.service';
import { PrivacyModule } from '../src/privacy/privacy.module';
import { RedisThrottlerStorage } from '../src/common/redis-throttler.storage';
import { ContentCache } from '../src/question/content-cache';
import {
  publishInvalidation,
  startInvalidation,
  stopInvalidation,
} from '../src/common/redis-invalidation';
import { PrivacyService } from '../src/privacy/privacy.service';
import { DataSource } from 'typeorm';
import { QuestionnaireSession } from '../src/answer/entities/questionnaire-session.entity';
import { Tenant } from '../src/tenant/entities/tenant.entity';
import { WebhookService } from '../src/integrations/webhook.service';
import { OutboxEvent } from '../src/integrations/outbox/outbox-event.entity';
import { SigningKey } from '../src/common/signing-key.entity';

describe('platform operations', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: 'sqljs',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
      API_KEY: 'ops-root',
    });
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, PrivacyModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });
  afterAll(async () => {
    await app.close();
  });

  it('retains the old public key when rotating and revokes it explicitly', async () => {
    const keys = app.get(KeysService);
    const old = keys.signing('EdDSA');
    const jwt = signJwt({ sub: 'person' }, old.key, 'EdDSA', { kid: old.kid });
    await request(app.getHttpServer())
      .post('/signing-keys/rotate')
      .set('x-api-key', 'ops-root')
      .expect(201);
    expect(keys.signing('EdDSA').kid).not.toBe(old.kid);
    const jwks = (await request(app.getHttpServer()).get('/.well-known/jwks.json').expect(200))
      .body;
    const jwk = jwks.keys.find((key: { kid: string }) => key.kid === old.kid);
    expect(verifyJwt(jwt, createPublicKey({ key: jwk, format: 'jwk' }), 'EdDSA').sub).toBe(
      'person',
    );
    await request(app.getHttpServer())
      .delete(`/signing-keys/${old.kid}`)
      .set('x-api-key', 'ops-root')
      .expect(200);
    expect(keys.jwks().keys.some((key) => key.kid === old.kid)).toBe(false);
  });

  it('reloads a newly rotated key when another instance verifies its kid', async () => {
    const first = app.get(KeysService);
    const second = new KeysService(app.get(DataSource).getRepository(SigningKey));
    await second.onModuleInit();
    try {
      await first.rotate();
      const current = first.signing('EdDSA');
      const jwt = signJwt({ sub: 'person' }, current.key, 'EdDSA', { kid: current.kid });
      const publicKey = await second.publicKey(current.kid, 'EdDSA');
      expect(verifyJwt(jwt, publicKey, 'EdDSA').sub).toBe('person');
      expect(second.signing('EdDSA').kid).toBe(current.kid);
    } finally {
      second.onModuleDestroy();
    }
  });
  it('signs webhook deliveries with both secrets during rotation', async () => {
    let signature = '';
    let body = '';
    const server = createServer((req, res) => {
      signature = String(req.headers['x-qml-signature']);
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => res.writeHead(204).end());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No receiver port');
      const http = request(app.getHttpServer());
      await http
        .patch('/tenants/default')
        .set('x-api-key', 'ops-root')
        .send({
          webhookUrl: `http://127.0.0.1:${address.port}`,
          webhookSecret: 'the-previous-secret-value',
        })
        .expect(200);
      const rotated = (
        await http.post('/tenant/webhook-secret/rotate').set('x-api-key', 'ops-root').expect(201)
      ).body;
      await app.get(WebhookService).deliver({
        tenantId: 'default',
        event: 'session.completed',
        delivery: 'delivery',
        payload: { data: {} },
        id: 1,
        target: 'webhook',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date(),
        createdAt: new Date(),
      } as OutboxEvent);
      const digest = (secret: string) =>
        `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
      expect(signature).toBe(`${digest(rotated.secret)},${digest('the-previous-secret-value')}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  it('calls registered erasers inside the user deletion transaction', async () => {
    const privacy = app.get(PrivacyService);
    let called = false;
    privacy.registerEraser('platform-test', async (_manager, tenant, user) => {
      called = tenant === 'default' && user === 'person';
      return 2;
    });
    const res = await request(app.getHttpServer())
      .delete('/users/person')
      .set('x-api-key', 'ops-root')
      .expect(200);
    expect(called).toBe(true);
    expect(res.body['platform-test']).toBe(2);
  });

  it('anonymizes and deletes completed sessions according to tenant retention', async () => {
    const http = request(app.getHttpServer());
    const question = (
      await http
        .post('/questions')
        .set('x-api-key', 'ops-root')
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
    const questionnaire = (
      await http
        .post('/questionnaires')
        .set('x-api-key', 'ops-root')
        .send({
          name: 'Retention',
          type: 'Questionnaire',
          pool: [{ type: 'question', question: question.id }],
        })
        .expect(201)
    ).body;
    const ids: number[] = [];
    for (const userId of ['keep-anonymous', 'delete']) {
      const session = (
        await http
          .post('/sessions')
          .set('x-api-key', 'ops-root')
          .send({
            questionnaireId: questionnaire.id,
            userId,
            metadata: { identifying: 'yes' },
          })
          .expect(201)
      ).body;
      await http
        .post(`/sessions/${session.id}/answer`)
        .set('x-session-token', session.token)
        .send({ userAnswer: 'a' })
        .expect(200);
      ids.push(session.id);
    }
    const db = app.get(DataSource);
    await db
      .getRepository(Tenant)
      .update('default', { anonymizeAfterDays: 10, deleteAfterDays: 20 });
    await db.getRepository(QuestionnaireSession).update(ids[0], {
      completedAt: new Date(Date.now() - 15 * 86400000),
      deviceHash: 'device',
      ipHash: 'ip',
    });
    await db
      .getRepository(QuestionnaireSession)
      .update(ids[1], { completedAt: new Date(Date.now() - 25 * 86400000) });
    let purged: number[] = [];
    app
      .get(PrivacyService)
      .registerSessionPurger('platform-test', async (_m, tenantId, sessionIds) => {
        expect(tenantId).toBe('default');
        purged = sessionIds;
        return 0;
      });
    await app.get(PrivacyService).retention();
    const anonymous = await db.getRepository(QuestionnaireSession).findOneBy({ id: ids[0] });
    expect(anonymous.userId).toBeNull();
    expect(anonymous.metadata).toBeNull();
    expect(anonymous.deviceHash).toBeNull();
    expect(anonymous.ipHash).toBeNull();
    expect(purged).toContain(ids[1]);
    expect(await db.getRepository(QuestionnaireSession).findOneBy({ id: ids[1] })).toBeNull();
  });
});

describe('shared Redis operations', () => {
  // CI can provide REDIS_URL directly; TEST_REDIS_URL supports a local forwarded container.
  const url = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL;
  (url ? it : it.skip)('shares throttling and broadcasts cache invalidation', async () => {
    process.env.REDIS_URL = url;
    const first = new RedisThrottlerStorage(url);
    const second = new RedisThrottlerStorage(url);
    const key = `test-${Date.now()}-${Math.random()}`;
    await startInvalidation();
    try {
      expect((await first.increment(key, 5000, 1, 5000, 'test')).isBlocked).toBe(false);
      expect((await second.increment(key, 5000, 1, 5000, 'test')).isBlocked).toBe(true);
      const cache = new ContentCache<string>(5000);
      cache.set('question', 'old');
      await publishInvalidation('qml:content');
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(cache.get('question')).toBeUndefined();
    } finally {
      await Promise.all([first.onModuleDestroy(), second.onModuleDestroy(), stopInvalidation()]);
      delete process.env.REDIS_URL;
    }
  });

  (url ? it : it.skip)('enforces a shared limit across two running applications', async () => {
    process.env.REDIS_URL = url;
    process.env.RATE_LIMIT = '1';
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');
    const apps: NestExpressApplication[] = [];
    try {
      for (let i = 0; i < 2; i++) {
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
        const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
        apps.push(app);
        await app.listen(0);
      }
      await request(apps[0].getHttpServer()).get('/health').expect(200);
      await request(apps[1].getHttpServer()).get('/health').expect(429);
    } finally {
      await Promise.all(apps.map((app) => app.close()));
      delete process.env.REDIS_URL;
      delete process.env.RATE_LIMIT;
    }
  });
});
