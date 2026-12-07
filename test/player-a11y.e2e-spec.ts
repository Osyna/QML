import { createServer, AddressInfo } from 'net';
import { once } from 'events';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Browser, Page } from 'puppeteer-core';

const puppeteer = process.getBuiltinModule('module').createRequire(__filename)(
  'puppeteer-core',
) as typeof import('puppeteer-core');

jest.setTimeout(180000);

const choices = [
  { id: 'a', answerText: 'Paris', isCorrect: true },
  { id: 'b', answerText: 'Rome' },
];
const image =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="100"%3E%3Crect width="100" height="100" fill="blue"/%3E%3C/svg%3E';
const definitions: Record<string, Record<string, unknown>> = {
  'Free-Text': { answers: [{ answerText: 'Paris' }] },
  'Fill-in-the-Blank': { blanks: [['Paris']] },
  MCQ: { answers: choices },
  'Yes-No': { answers: [{ answerText: 'Yes', isCorrect: true }] },
  Dropdown: { answers: choices },
  'Picture-Choice': { answers: choices },
  Likert: { answers: choices },
  Numeric: { answers: [{ answerText: '5' }] },
  Math: { answers: [{ answerText: '2x' }] },
  Slider: { range: { min: 0, max: 10, step: 1 } },
  Rating: {},
  NPS: {},
  'Semantic-Differential': { range: { min: 1, max: 7, minLabel: 'Cold', maxLabel: 'Warm' } },
  Ranking: { answers: choices },
  Matching: {
    pairs: [
      { left: 'France', right: 'Paris' },
      { left: 'Italy', right: 'Rome' },
    ],
  },
  'Drag-and-Drop': {
    pairs: [
      { left: 'France', right: 'Paris' },
      { left: 'Italy', right: 'Rome' },
    ],
  },
  Matrix: { rows: ['Quality'], columns: ['Good', 'Bad'] },
  Hotspot: {
    multimedia: image,
    regions: [{ id: 'center', shape: 'circle', coords: [50, 50, 20], isCorrect: true }],
  },
  Code: { language: 'javascript', starter: 'console.log(1)', tests: [{ input: '', output: '1' }] },
  'Media-Response': {},
  Date: {},
  Email: {},
  Demographic: {},
  'File-Upload': {},
  Statement: {},
};

describe('Player accessibility (e2e)', () => {
  let app: NestExpressApplication;
  let browser: Browser;
  let base: string;
  let paths: Record<string, unknown>;
  const ids: Record<string, number> = {};
  const http = () => request(app.getHttpServer());
  const create = async (type: string, content: Record<string, unknown>, extra = {}) => {
    const result = await http()
      .post('/questions?allowDuplicate=true')
      .set('x-api-key', 'root-key')
      .send({ type, content: { text: `${type} question`, ...content }, ...extra })
      .expect(201);
    return result.body.id as number;
  };
  const questionnaire = async (questions: number[], extra = {}) => {
    const result = await http()
      .post('/questionnaires')
      .set('x-api-key', 'root-key')
      .send({
        name: 'Accessibility',
        type: 'Questionnaire',
        pool: questions.map((question) => ({ type: 'question', question })),
        ...extra,
      })
      .expect(201);
    return result.body.id as number;
  };
  const open = async (page: Page, id: number, theme = '') => {
    await page.goto(`${base}/player/index.html?questionnaire=${id}&theme=${theme}`);
    await page.waitForFunction(
      () => !!document.querySelector('qml-player')?.shadowRoot?.querySelector('form'),
    );
    await page.addScriptTag({ path: require.resolve('axe-core') });
  };
  const audit = async (page: Page, state: string) => {
    const violations = await page.evaluate(async () => {
      const axe = (window as any).axe;
      return (
        await axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        })
      ).violations;
    });
    expect({ state, violations }).toEqual({ state, violations: [] });
  };
  beforeAll(async () => {
    try {
      // Local upload links embed PUBLIC_URL, so the port is chosen before the app reads config.
      const probe = createServer().listen(0);
      await once(probe, 'listening');
      const port = (probe.address() as AddressInfo).port;
      await new Promise((resolve) => probe.close(resolve));
      Object.assign(process.env, {
        PORT: String(port),
        PUBLIC_URL: `http://127.0.0.1:${port}`,
        MEDIA_DIR: mkdtempSync(join(tmpdir(), 'qml-player-media-')),
        DB_TYPE: 'sqljs',
        DB_SYNCHRONIZE: 'true',
        DB_MIGRATIONS_RUN: 'false',
        API_KEY: 'root-key',
        USER_TOKEN_SECRET: '',
        WEBHOOK_URL: '',
        WEBHOOK_SECRET: '',
        RATE_LIMIT: '10000',
        SESSION_RATE_LIMIT: '10000',
      });
      const { AppModule } = await import('../src/app.module');
      const { configureApp } = await import('../src/app.setup');
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
      await app.listen(port, '127.0.0.1');
      base = `http://127.0.0.1:${port}`;
      paths = (await http().get('/openapi.json').expect(200)).body.paths;
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
        headless: true,
      });
      for (const [type, content] of Object.entries(definitions))
        ids[type] = await create(type, content);
    } catch (error) {
      console.error('Player audit setup failed:', error);
      throw error;
    }
  });
  afterAll(async () => {
    await browser?.close();
    await app?.close();
  });

  it('audits all 25 question screens in both themes', async () => {
    expect(Object.keys(definitions)).toHaveLength(25);
    const page = await browser.newPage();
    try {
      for (const [type, id] of Object.entries(ids)) {
        const quiz = await questionnaire([id]);
        for (const theme of ['', 'high-contrast']) {
          await open(page, quiz, theme);
          await audit(page, `${type} ${theme || 'default'}`);
        }
      }
    } finally {
      await page.close();
    }
  });

  it('audits retry, hint, and results and completes using only the keyboard', async () => {
    const hinted = await create(
      'MCQ',
      { answers: choices, hints: [{ hintText: 'It is in France', cost: 0 }] },
      { autoHints: true },
    );
    const quiz = await questionnaire([hinted, ids.Slider, ids.Matching]);
    const page = await browser.newPage();
    try {
      for (const theme of ['', 'high-contrast']) {
        await open(page, quiz, theme);
        await page.keyboard.press('Tab');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() =>
          document.querySelector('qml-player')?.shadowRoot?.textContent?.includes('Try again'),
        );
        await audit(page, `retry and hint ${theme}`);
        await page.keyboard.press('Tab');
        await page.keyboard.press('Space');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() =>
          document
            .querySelector('qml-player')
            ?.shadowRoot?.textContent?.includes('Slider question'),
        );
        await page.keyboard.press('Tab');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() =>
          document
            .querySelector('qml-player')
            ?.shadowRoot?.textContent?.includes('Matching question'),
        );
        await page.keyboard.press('Tab');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Tab');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() =>
          document.querySelector('qml-player')?.shadowRoot?.textContent?.includes('Completed'),
        );
        await audit(page, `results ${theme}`);
      }
    } finally {
      await page.close();
    }
  });

  it('exercises available integrity and upload endpoints through the player', async () => {
    const integrity = !!paths['/sessions/{id}/events'];
    const uploads = !!paths['/media/uploads'];
    console.info(`Player optional endpoint coverage: integrity=${integrity}, uploads=${uploads}`);
    if (integrity) {
      const quiz = await questionnaire([ids.MCQ], { proctoring: { recordEvents: true } });
      const page = await browser.newPage();
      try {
        await open(page, quiz);
        const posted = page.waitForResponse(
          (response) =>
            response.url().endsWith('/events') && response.request().method() === 'POST',
        );
        await page.evaluate(() => window.dispatchEvent(new Event('resize')));
        const response = await posted;
        expect(response.status()).toBe(204);
        expect(response.request().headers()['x-qml-device']).toBe(
          await page.evaluate(() => localStorage.getItem('qml-device')),
        );
        expect(response.request().postData()).toContain('resize');
      } finally {
        await page.close();
      }
    }
    if (uploads) {
      for (const type of ['File-Upload', 'Media-Response']) {
        const quiz = await questionnaire([ids[type]]);
        const page = await browser.newPage();
        try {
          await open(page, quiz);
          const file = await page.evaluateHandle(() =>
            document.querySelector('qml-player')!.shadowRoot!.querySelector('input[type=file]'),
          );
          const uploaded = page.waitForResponse(
            (response) =>
              response.url().endsWith('/media/uploads') && response.request().method() === 'POST',
          );
          const input = file.asElement();
          if (!input) throw new Error('File input missing');
          await (input as any).uploadFile(join(process.cwd(), 'package.json'));
          expect((await uploaded).ok()).toBe(true);
          await page.waitForFunction(() =>
            document
              .querySelector('qml-player')
              ?.shadowRoot?.textContent?.includes('Upload complete.'),
          );
          const answer = page.waitForResponse(
            (response) =>
              /\/sessions\/\d+\/answer$/.test(response.url()) &&
              response.request().method() === 'POST',
          );
          await page.evaluate(() =>
            (
              document
                .querySelector('qml-player')!
                .shadowRoot!.querySelector('button[type=submit]') as HTMLButtonElement
            ).click(),
          );
          expect((await answer).ok()).toBe(true);
          await page.waitForFunction(() =>
            document.querySelector('qml-player')?.shadowRoot?.textContent?.includes('Completed'),
          );
        } finally {
          await page.close();
        }
      }
    }
  });
});
