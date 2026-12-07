import { execFile, execFileSync, spawn } from 'child_process';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createServer } from 'net';
import { readFileSync } from 'fs';
import { promisify } from 'util';

jest.setTimeout(300000);
const project = `qml-contract-${process.pid}`;
const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', '-p', project, '-f', 'docker-compose.contract.yml', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 240000,
  });
const port = (service: string, internal: number) =>
  Number(compose('port', service, String(internal)).trim().split(':').pop());
const auth = `Basic ${Buffer.from('contract:contract').toString('base64')}`;
let app: NestExpressApplication;
let judgeProblem = '';
try {
  execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '--privileged',
      '--entrypoint',
      '/bin/bash',
      'judge0/judge0:1.13.1',
      '-c',
      'isolate --cg --box-id=23 --init',
    ],
    { encoding: 'utf8', stdio: 'pipe', timeout: 30000 },
  );
} catch (error) {
  const message = String((error as { stderr?: Buffer }).stderr ?? error);
  if (!message.includes('Failed to create control group')) throw error;
  judgeProblem = message.trim();
}
let ralph: string;
let publicUrl: string;

async function waitFor(url: string) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      /* service starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Service did not become ready: ${url}`);
}

beforeAll(async () => {
  compose(
    'run',
    '--rm',
    'ralph',
    'ralph',
    'auth',
    '--write-to-disk',
    '--username',
    'contract',
    '--password',
    'contract',
    '--scope',
    'statements/write',
    '--scope',
    'statements/read',
    '--agent-ifi-mbox',
    'mailto:contract@example.com',
  );
  compose('up', '-d', 'ralph', 'ollama', 'moodle');
  const ollama = `http://127.0.0.1:${port('ollama', 11434)}`;
  await waitFor(`${ollama}/api/tags`);
  if (!judgeProblem) {
    compose('up', '-d', 'judge-db', 'judge-redis');
    await new Promise((resolve) => setTimeout(resolve, 6000));
    compose('up', '-d', 'judge', 'judge-worker');
    process.env.CODE_RUNNER_URL = `http://127.0.0.1:${port('judge', 2358)}`;
    await waitFor(`${process.env.CODE_RUNNER_URL}/languages`);
  }
  ralph = `http://127.0.0.1:${port('ralph', 8100)}`;
  await waitFor(`${ralph}/whoami`);
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, '0.0.0.0', resolve));
  const apiPort = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  const gateway = execFileSync(
    'docker',
    ['network', 'inspect', 'bridge', '--format', '{{(index .IPAM.Config 0).Gateway}}'],
    { encoding: 'utf8' },
  ).trim();
  publicUrl = `http://${gateway}:${apiPort}`;
  Object.assign(process.env, {
    DB_TYPE: 'sqljs',
    DB_SYNCHRONIZE: 'true',
    DB_MIGRATIONS_RUN: 'false',
    API_KEY: 'contract-test',
    OUTBOX_POLL_MS: '50',
    PUBLIC_URL: publicUrl,
    XAPI_ENDPOINT: `${ralph}/xAPI`,
    XAPI_AUTH: auth,
    AI_API_KEY: 'local',
    AI_BASE_URL: `${ollama}/v1`,
    AI_MODEL: 'qwen2.5:3b',
    AI_TIMEOUT_MS: '120000',
  });
  const { AppModule } = await import('../../src/app.module');
  const { InteropModule } = await import('../../src/interop/interop.module');
  const { configureApp } = await import('../../src/app.setup');
  const module = await Test.createTestingModule({ imports: [AppModule, InteropModule] }).compile();
  app = configureApp(module.createNestApplication<NestExpressApplication>());
  await app.listen(apiPort, '0.0.0.0');
});
afterAll(async () => {
  await app?.close();
  compose('down', '--volumes', '--remove-orphans');
});

it('delivers completion statements accepted by Ralph and reads them back', async () => {
  const http = request(app.getHttpServer());
  const question = await http
    .post('/questions')
    .set('x-api-key', 'contract-test')
    .send({
      type: 'MCQ',
      content: {
        text: 'Which?',
        answers: [
          { id: 'a', answerText: 'A', isCorrect: true },
          { id: 'b', answerText: 'B' },
        ],
      },
    })
    .expect(201);
  const questionnaire = await http
    .post('/questionnaires')
    .set('x-api-key', 'contract-test')
    .send({
      name: 'Contract',
      type: 'PathBased',
      passPercentage: 50,
      pool: [{ type: 'question', question: question.body.id }],
    })
    .expect(201);
  const session = await http
    .post('/sessions')
    .send({ questionnaireId: questionnaire.body.id, userId: 'contract-learner' })
    .expect(201);
  await http
    .post(`/sessions/${session.body.id}/answer`)
    .set('x-session-token', session.body.token)
    .send({ userAnswer: 'a', step: 0 })
    .expect(200);
  const deadline = Date.now() + 15000;
  let statements: any[] = [];
  while (Date.now() < deadline) {
    const result = await fetch(`${ralph}/xAPI/statements`, {
      headers: { authorization: auth, 'X-Experience-API-Version': '1.0.3' },
    });
    if (!result.ok)
      throw new Error(`Ralph query returned ${result.status}: ${await result.text()}`);
    statements = ((await result.json()) as { statements: any[] }).statements;
    if (statements.length >= 3) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  expect(statements.map((s) => s.verb.id)).toEqual(
    expect.arrayContaining([
      'http://adlnet.gov/expapi/verbs/answered',
      'http://adlnet.gov/expapi/verbs/completed',
      'http://adlnet.gov/expapi/verbs/passed',
    ]),
  );
  expect(statements.every((s) => s.actor.account.name === 'contract-learner')).toBe(true);
});
it('grades meaning and generates questions using Ollama', async () => {
  compose('exec', '-T', 'ollama', 'ollama', 'pull', 'qwen2.5:3b');
  const http = request(app.getHttpServer());
  const question = await http
    .post('/questions')
    .set('x-api-key', 'contract-test')
    .send({
      type: 'Free-Text',
      points: 1,
      content: { text: 'What is the capital of France?', answers: [{ answerText: 'Paris' }] },
      check: { method: 'AI', checkType: 'Meaning' },
    })
    .expect(201);
  const correct = await http
    .post('/answers')
    .send({ questionId: question.body.id, userAnswer: 'Paris is the capital of France.' })
    .expect(201);
  const nonsense = await http
    .post('/answers')
    .send({ questionId: question.body.id, userAnswer: 'Purple elephants dance on Jupiter.' })
    .expect(201);
  expect(correct.body.validationResult.score).toBeGreaterThan(nonsense.body.validationResult.score);
  const generated = await http
    .post('/questions/generate')
    .set('x-api-key', 'contract-test')
    .send({
      topic: 'single digit addition, write each question as a + b = ?',
      count: 1,
      types: ['MCQ'],
    })
    .expect(201);
  if (!generated.body.questions.length)
    throw new Error(`No valid generated questions: ${JSON.stringify(generated.body.rejected)}`);
  for (const q of generated.body.questions) {
    const sum = q.content.text.match(/(\d+)\s*\+\s*(\d+)/);
    expect(sum).not.toBeNull();
    expect(Number(q.content.answers.find((a: any) => a.isCorrect).answerText)).toBe(
      Number(sum[1]) + Number(sum[2]),
    );
  }
});

(judgeProblem ? it.skip : it)(
  `executes Code questions in Judge0${judgeProblem ? ` (unavailable: ${judgeProblem})` : ''}`,
  async () => {
    const http = request(app.getHttpServer());
    const question = await http
      .post('/questions')
      .set('x-api-key', 'contract-test')
      .send({
        type: 'Code',
        content: { text: 'Print four', language: 'python', tests: [{ input: '', output: '4' }] },
      })
      .expect(201);
    const result = await http
      .post('/answers')
      .send({ questionId: question.body.id, userAnswer: 'print(2+2)' })
      .expect(201);
    expect(result.body.validationResult.outcome).toBe('correct');
  },
);

it('launches as a Moodle student and returns the grade through AGS', async () => {
  compose('stop', 'ollama');
  const moodle = 'http://127.0.0.1:18080';
  const readyBy = Date.now() + 180000;
  while (!compose('logs', 'moodle').includes('Starting Apache')) {
    if (Date.now() > readyBy) throw new Error('Moodle did not finish installation');
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  await waitFor(`${moodle}/login/index.php`);
  const runPhp = (file: string, env: string[]) =>
    new Promise<string>((resolve, reject) => {
      const child = spawn('docker', [
        'compose',
        '-p',
        project,
        '-f',
        'docker-compose.contract.yml',
        'exec',
        '-T',
        ...env.flatMap((entry) => ['-e', entry]),
        'moodle',
        'php',
      ]);
      let output = '',
        errors = '';
      child.stdout.on('data', (data) => {
        output += data;
      });
      child.stderr.on('data', (data) => {
        errors += data;
      });
      child.on('error', reject);
      child.on('close', (code) =>
        code === 0 ? resolve(output) : reject(new Error(`Moodle PHP exited ${code}: ${errors}`)),
      );
      child.stdin.end(readFileSync(file));
    });
  const setup = JSON.parse(await runPhp('test/contract/moodle.php', [`QML_URL=${publicUrl}`]));
  const http = request(app.getHttpServer());
  const question = await http
    .post('/questions')
    .set('x-api-key', 'contract-test')
    .send({
      type: 'MCQ',
      content: {
        text: 'Moodle question',
        answers: [
          { id: 'a', answerText: 'Correct', isCorrect: true },
          { id: 'b', answerText: 'Wrong' },
        ],
      },
    })
    .expect(201);
  const questionnaire = await http
    .post('/questionnaires')
    .set('x-api-key', 'contract-test')
    .send({
      name: 'Moodle course',
      type: 'PathBased',
      passPercentage: 50,
      pool: [{ type: 'question', question: question.body.id }],
    })
    .expect(201);
  await http
    .post('/lti/platforms')
    .set('x-api-key', 'contract-test')
    .send({
      issuer: setup.platform.platformid,
      clientId: setup.clientid,
      authLoginUrl: setup.platform.authrequesturl,
      authTokenUrl: setup.platform.accesstokenurl,
      jwksUrl: setup.platform.publickeyseturl,
      deploymentIds: [String(setup.typeid)],
      defaultQuestionnaireId: questionnaire.body.id,
    })
    .expect(201);
  await promisify(execFile)(
    process.execPath,
    ['test/contract/moodle-browser.mjs', moodle, String(setup.cmid), publicUrl],
    { timeout: 90000 },
  );
  let grade: number | null = null;
  const deadline = Date.now() + 30000;
  while (grade === null && Date.now() < deadline) {
    grade = JSON.parse(
      await runPhp('test/contract/moodle-grade.php', [
        `MOODLE_USERID=${setup.userid}`,
        `MOODLE_COURSEID=${setup.courseid}`,
      ]),
    ).grade;
    if (grade === null) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (grade === null) {
    const outbox = await http.get('/outbox').set('x-api-key', 'contract-test').expect(200);
    throw new Error(
      `Moodle grade missing; outbox: ${JSON.stringify(outbox.body.map((event: any) => ({ target: event.target, status: event.status, error: event.lastError })))}`,
    );
  }
  expect(Number(grade)).toBe(100);
});
