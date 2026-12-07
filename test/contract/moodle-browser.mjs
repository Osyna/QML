import puppeteer from 'puppeteer-core';

const [moodle, cmid, tool] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium',
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--unsafely-treat-insecure-origin-as-secure=${tool}`,
  ],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('requestfailed', (request) =>
    errors.push(`${request.url()}: ${request.failure()?.errorText}`),
  );
  await page.goto(`${moodle}/login/index.php`, { waitUntil: 'networkidle2' });
  await page.type('#username', 'contractstudent');
  await page.type('#password', 'ContractPass123!');
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle2' }),
    page.click('#loginbtn'),
  ]);
  if (page.url().includes('/login/index.php'))
    throw new Error(
      `Moodle login failed: ${(await page.$eval('body', (el) => el.innerText)).slice(0, 1000)}`,
    );
  await page.goto(`${moodle}/mod/lti/view.php?id=${cmid}`, { waitUntil: 'networkidle2' });
  const until = Date.now() + 30000;
  let frame = page.frames().find((f) => f.url().includes('/player/index.html'));
  while (!frame && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    frame = page.frames().find((f) => f.url().includes('/player/index.html'));
  }
  if (!frame)
    throw new Error(
      `LTI player did not launch: ${page
        .frames()
        .map((f) => f.url())
        .join(', ')}`,
    );
  const answer = await frame
    .waitForSelector('qml-player >>> input[type=radio]', { timeout: 30000 })
    .catch(async (error) => {
      const state = await frame.$eval('qml-player', (el) => ({
        html: el.outerHTML,
        shadow: el.shadowRoot?.innerHTML,
      }));
      throw new Error(
        `${error.message}; player: ${JSON.stringify(state)}; errors: ${errors.join('; ')}`,
      );
    });
  await answer.click();
  const submit = await frame.waitForSelector('qml-player >>> button[type=submit]');
  await submit.click();
  await frame.waitForFunction(
    () => document.querySelector('qml-player')?.shadowRoot?.textContent?.includes('Completed'),
    { timeout: 30000 },
  );
} finally {
  await browser.close();
}
