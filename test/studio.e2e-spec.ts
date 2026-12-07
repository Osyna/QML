import { AddressInfo } from 'net';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { Browser, Page } from 'puppeteer-core';

const puppeteer = process.getBuiltinModule('module').createRequire(__filename)(
  'puppeteer-core',
) as typeof import('puppeteer-core');

describe('Studio authoring (e2e)', () => {
  let app: NestExpressApplication;
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    Object.assign(process.env, {
      DB_TYPE: 'sqljs',
      API_KEY: 'studio-root',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
    });
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/app.setup');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0);
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium',
      headless: true,
      args: ['--no-sandbox'],
    });
    page = await browser.newPage();
    await page.setViewport({ width: 640, height: 400, deviceScaleFactor: 2 });
    await page.goto(
      `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/studio/`,
    );
  });
  afterAll(async () => {
    await browser?.close();
    await app?.close();
  });

  it('creates a question and a validated branching questionnaire and publishes it', async () => {
    const button = async (text: string) => {
      await page.locator(`::-p-aria([name="${text}"][role="button"])`).click();
    };
    const field = async (label: string, value: string) => {
      await page.locator(`::-p-aria(${label})`).fill(value);
    };
    await field('API key', 'studio-root');
    await button('Connect');
    await page.screenshot({ path: '/tmp/qml-studio-connect.png' });
    await button('New question');
    await field('Question text', 'Which color is primary?');
    await field('Answer 1', 'Red');
    await field('Answer 2', 'Green');
    await button('Save question');
    await page.waitForFunction(() => document.body.textContent?.includes('Question saved'));
    await button('Questionnaires');
    await button('New questionnaire');
    await field('Name', 'Colors');
    await page.evaluate(() => {
      const select = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).find((s) =>
        s.parentElement?.textContent?.startsWith('Add node'),
      )!;
      select.value = 'question';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.evaluate(() => {
      const select = Array.from(document.querySelectorAll<HTMLSelectElement>('.node select')).find(
        (s) => s.parentElement?.textContent?.startsWith('Question'),
      )!;
      select.value = select.options[1].value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.evaluate(() => {
      const select = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).find((s) =>
        s.parentElement?.textContent?.startsWith('Add node'),
      )!;
      select.value = 'path';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.evaluate(() => {
      const selects = Array.from(
        document.querySelectorAll<HTMLSelectElement>('.node select'),
      ).filter((s) => s.parentElement?.textContent?.startsWith('Question'));
      const select = selects[1];
      select.value = select.options[1].value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    page.once('dialog', (dialog) => void dialog.accept('correct'));
    await button('Add branch');
    await page.evaluate(() => {
      const selects = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).filter(
        (s) => s.parentElement?.textContent?.startsWith('Add node'),
      );
      const select = selects[0];
      select.value = 'goto';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await field('Go to label', 'missing');
    await page.waitForFunction(() => document.body.textContent?.includes('missing'));
    await field('Go to label', 'finish');
    await page.evaluate(() => {
      const selects = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).filter(
        (s) => s.parentElement?.textContent?.startsWith('Add node'),
      );
      const select = selects[selects.length - 1];
      select.value = 'end';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const labelInputs = await page.$$('.node > label input');
    await labelInputs[labelInputs.length - 1].type('finish');
    await page.waitForFunction(() =>
      document.body.textContent?.includes('Flow validation: no issues'),
    );
    await page.waitForFunction(() =>
      document
        .querySelector('qml-player')
        ?.shadowRoot?.textContent?.includes('Which color is primary?'),
    );
    const layout = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
      regions: Array.from(document.querySelectorAll('main, .workspace > .panel')).map((element) => {
        const bounds = element.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right };
      }),
    }));
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
    expect(layout.regions.length).toBeGreaterThanOrEqual(3);
    for (const region of layout.regions) {
      expect(region.left).toBeGreaterThanOrEqual(0);
      expect(region.right).toBeLessThanOrEqual(layout.width);
    }
    await page.screenshot({ path: '/tmp/qml-studio-zoom.png', fullPage: true });
    await button('Publish');
    await page.waitForFunction(() => document.body.textContent?.includes('Published'));
  }, 60000);
});
