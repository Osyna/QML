import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createServer, Server } from 'http';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { execFileSync } from 'child_process';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MediaObject } from '../src/media/media.entity';
import request from 'supertest';
import { OpenAiTranscriber } from '../src/media/openai-transcriber';
import { MediaService } from '../src/media/media.service';

describe('Media (e2e)', () => {
  let app: NestExpressApplication;
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'qml-media-'));
    Object.assign(process.env, {
      DB_TYPE: 'sqljs',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
      API_KEY: 'media-root',
      MEDIA_DIR: directory,
      MEDIA_DRIVER: 'local',
      PUBLIC_URL: 'http://localhost:3000',
    });
    const { AppModule } = await import('../src/app.module');
    const { MediaModule } = await import('../src/media/media.module');
    const { configureApp } = await import('../src/app.setup');
    const module = await Test.createTestingModule({ imports: [AppModule, MediaModule] }).compile();
    app = configureApp(module.createNestApplication<NestExpressApplication>());
    await app.listen(0);
  });
  afterAll(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('uploads, answers, and restricts reads to the owner', async () => {
    const http = request(app.getHttpServer());
    const question = (
      await http
        .post('/questions')
        .set('x-api-key', 'media-root')
        .send({ type: 'File-Upload', content: { text: 'Upload' } })
        .expect(201)
    ).body;
    const questionnaire = (
      await http
        .post('/questionnaires')
        .set('x-api-key', 'media-root')
        .send({
          name: 'Upload',
          type: 'Questionnaire',
          pool: [{ type: 'question', question: question.id }],
        })
        .expect(201)
    ).body;
    const owner = (
      await http.post('/sessions').send({ questionnaireId: questionnaire.id }).expect(201)
    ).body;
    const other = (
      await http.post('/sessions').send({ questionnaireId: questionnaire.id }).expect(201)
    ).body;
    const created = (
      await http
        .post('/media/uploads')
        .set('x-session-token', owner.token)
        .send({
          sessionId: owner.id,
          questionId: question.id,
          fileName: 'a.txt',
          mimeType: 'text/plain',
          size: 3,
        })
        .expect(201)
    ).body;
    const path = new URL(created.uploadUrl).pathname + new URL(created.uploadUrl).search;
    await http.put(path).set('content-type', 'text/plain').send('abcd').expect(413);
    await http.put(path).set('content-type', 'image/png').send('abc').expect(415);
    await http
      .put(path.replace(/expires=\d+/, 'expires=1'))
      .set('content-type', 'text/plain')
      .send('abc')
      .expect(403);
    await http.put(path).set('content-type', 'text/plain').send('abc').expect(204);
    await http.get(`/media/${created.id}`).set('x-session-token', owner.token).expect(200, 'abc');
    await http.get(`/media/${created.id}`).set('x-session-token', other.token).expect(403);
    await http
      .post(`/sessions/${other.id}/answer`)
      .set('x-session-token', other.token)
      .send({ userAnswer: { url: created.url, name: 'a.txt', size: 3, type: 'text/plain' } })
      .expect(400);
    await http
      .post(`/sessions/${owner.id}/answer`)
      .set('x-session-token', owner.token)
      .send({ userAnswer: { url: created.url, name: 'a.txt', size: 3, type: 'text/plain' } })
      .expect(200);
    await http
      .post('/media/uploads')
      .set('x-session-token', other.token)
      .send({
        sessionId: other.id,
        fileName: 'large.txt',
        mimeType: 'text/plain',
        size: 51 * 1024 * 1024,
      })
      .expect(413);
  });
  it('retains deletion tombstones when storage deletion fails and retries', async () => {
    const http = request(app.getHttpServer());
    const question = (
      await http
        .post('/questions')
        .set('x-api-key', 'media-root')
        .send({ type: 'File-Upload', content: { text: 'Upload for deletion' } })
        .expect(201)
    ).body;
    const questionnaire = (
      await http
        .post('/questionnaires')
        .set('x-api-key', 'media-root')
        .send({
          name: 'Retention',
          type: 'Questionnaire',
          pool: [{ type: 'question', question: question.id }],
        })
        .expect(201)
    ).body;
    const session = (
      await http.post('/sessions').send({ questionnaireId: questionnaire.id }).expect(201)
    ).body;
    const upload = (
      await http
        .post('/media/uploads')
        .set('x-session-token', session.token)
        .send({ sessionId: session.id, fileName: 'a.txt', mimeType: 'text/plain', size: 3 })
        .expect(201)
    ).body;
    const url = new URL(upload.uploadUrl);
    await http
      .put(url.pathname + url.search)
      .set('content-type', 'text/plain')
      .send('abc')
      .expect(204);
    const service = app.get(MediaService);
    const data = app.get(DataSource);
    const internal = service as unknown as {
      remove: (object: MediaObject) => Promise<void>;
      cleanup: () => Promise<void>;
    };
    const failure = jest
      .spyOn(internal, 'remove')
      .mockRejectedValueOnce(new Error('storage unavailable'));
    expect(
      await data.transaction((manager) => service.purgeSessions(manager, 'default', [session.id])),
    ).toBe(1);
    await http.get(`/media/${upload.id}`).set('x-api-key', 'media-root').expect(404);
    await data
      .getRepository(MediaObject)
      .update(upload.id, { deletedAt: new Date(Date.now() - 61000) });
    await internal.cleanup();
    expect((await data.getRepository(MediaObject).findOneBy({ id: upload.id }))?.status).toBe(
      'deleting',
    );
    failure.mockRestore();
    await internal.cleanup();
    expect(await data.getRepository(MediaObject).findOneBy({ id: upload.id })).toBeNull();
  });

  it('transcribes media and opens the circuit after provider failures', async () => {
    let fail = false;
    let calls = 0;
    const server: Server = createServer((_req, res) => {
      calls++;
      res.statusCode = fail ? 500 : 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ text: 'hello' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No server address');
      const base = `http://127.0.0.1:${address.port}`;
      const http = request(app.getHttpServer());
      const upload = (
        await http
          .post('/media/uploads')
          .set('x-api-key', 'media-root')
          .send({ fileName: 'audio.wav', mimeType: 'audio/wav', size: 5 })
          .expect(201)
      ).body;
      const signed = new URL(upload.uploadUrl);
      await http
        .put(signed.pathname + signed.search)
        .set('content-type', 'audio/wav')
        .send(Buffer.from('audio'))
        .expect(204);
      const transcriber = new OpenAiTranscriber(app.get(MediaService), {
        apiKey: 'key',
        baseUrl: base,
        breakerThreshold: 2,
      });
      expect(await transcriber.transcribe({ url: upload.url })).toBe('hello');
      fail = true;
      await expect(transcriber.transcribe({ url: upload.url })).rejects.toThrow();
      await expect(transcriber.transcribe({ url: upload.url })).rejects.toThrow();
      await expect(transcriber.transcribe({ url: upload.url })).rejects.toThrow('circuit is open');

      expect(calls).toBe(3);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
  it('completes S3 uploads and detects a replay against a real S3 gateway', async () => {
    const port = 20000 + Math.floor(Math.random() * 10000);
    const container = execFileSync(
      'docker',
      [
        'run',
        '-d',
        '--rm',
        '--network',
        'host',
        'chrislusf/seaweedfs:latest',
        'server',
        '-s3',
        `-s3.port=${port}`,
        `-master.port=${port + 1}`,
        `-filer.port=${port + 2}`,
        `-volume.port=${port + 3}`,
      ],
      { encoding: 'utf8' },
    ).trim();
    let s3app: NestExpressApplication | undefined;
    let client: S3Client | undefined;
    try {
      const endpoint = `http://127.0.0.1:${port}`;
      client = new S3Client({
        region: 'us-east-1',
        endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' },
      });
      let ready = false;
      for (let i = 0; i < 50; i++) {
        try {
          const response = await fetch(endpoint, { signal: AbortSignal.timeout(200) });
          if (response.status < 500) {
            ready = true;
            break;
          }
        } catch {
          /* server starting */
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!ready) throw new Error('S3 gateway failed to start');
      await client.send(new CreateBucketCommand({ Bucket: 'media-test' }));
      Object.assign(process.env, {
        MEDIA_DRIVER: 's3',
        S3_BUCKET: 'media-test',
        S3_REGION: 'us-east-1',
        S3_ENDPOINT: endpoint,
        S3_FORCE_PATH_STYLE: 'true',
        S3_ACCESS_KEY_ID: 'minioadmin',
        S3_SECRET_ACCESS_KEY: 'minioadmin',
      });
      const { AppModule } = await import('../src/app.module');
      const { MediaModule } = await import('../src/media/media.module');
      const { configureApp } = await import('../src/app.setup');
      const baseConfig = app.get(ConfigService);
      const config = Object.create(baseConfig) as ConfigService;
      config.get = ((key: string, ...rest: unknown[]) =>
        key.startsWith('S3_') || key === 'MEDIA_DRIVER'
          ? process.env[key]
          : (baseConfig.get as (...args: unknown[]) => unknown).call(
              baseConfig,
              key,
              ...rest,
            )) as ConfigService['get'];
      const module = await Test.createTestingModule({ imports: [AppModule, MediaModule] })
        .overrideProvider(ConfigService)
        .useValue(config)
        .compile();
      s3app = configureApp(module.createNestApplication<NestExpressApplication>());
      await s3app.listen(0);
      const http = request(s3app.getHttpServer());
      const upload = (
        await http
          .post('/media/uploads')
          .set('x-api-key', 'media-root')
          .send({ fileName: 'a.txt', mimeType: 'text/plain', size: 3 })
          .expect(201)
      ).body;
      const put = await fetch(upload.uploadUrl, {
        method: 'PUT',
        headers: upload.headers,
        body: 'abc',
      });
      if (!put.ok) throw new Error(`S3 PUT ${put.status}: ${await put.text()}`);
      await http.get(`/media/${upload.id}`).set('x-api-key', 'media-root').expect(404);
      await http.post(`/media/${upload.id}/complete`).set('x-api-key', 'media-root').expect(204);
      await http.get(`/media/${upload.id}`).set('x-api-key', 'media-root').expect(200, 'abc');
      expect(
        (await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.headers, body: 'xyz' })).ok,
      ).toBe(true);
      await http.get(`/media/${upload.id}`).set('x-api-key', 'media-root').expect(409);
    } finally {
      if (s3app) await s3app.close();
      client?.destroy();
      execFileSync('docker', ['rm', '-f', container]);
      process.env.MEDIA_DRIVER = 'local';
    }
  }, 30000);
});
