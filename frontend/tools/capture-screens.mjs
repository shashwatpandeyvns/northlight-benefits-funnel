/* global process, console, URL, window, Event */
/**
 * UI screenshot capture (design review aid, not a test).
 *
 *   npm run build -w frontend
 *   node frontend/tools/capture-screens.mjs <out-dir>        e.g. docs/ui-screenshots/after
 *
 * Serves frontend/dist on a local port with SPA fallback, mocks /api/* inside the browser (no Worker, no D1,
 * no network), walks the funnel with SYNTHETIC data only, and saves full-page PNGs at 390 px and 1280 px.
 * Timers are driven with Playwright's fake clock so the selected state and the result sequence can be captured.
 */
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '..', 'dist');
const outDir = resolve(process.cwd(), process.argv[2] ?? 'docs/ui-screenshots/after');
mkdirSync(outDir, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  let file = join(dist, path);
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const WALK = {
  receiving_ben: 'none',
  page_sm72h5: 'not_working',
  lastworked: 'within_4_months',
  fiveyearwork: 'gt_6_years',
  outofwork: 'yes',
  conditionstart: 'within_6_months',
  visit: 'yes',
  page_igxwft: 'yes',
  attorney: 'yes',
  attorneyfirm: 'other_none',
  page_9rrpa3: 'yes',
  page_sozf2w: 'requested_hearing',
  page_doic6e: 'hearing_scheduled',
  page_6dkfid: 'june',
  page_1kwm6b: 'female',
  page_uhs14w: '55_63',
  page_8w2qbu: 'married',
};
const SHOOT = { receiving_ben: 'q01', conditionstart: 'q07-helptext', attorneyfirm: 'q12-long-list', page_6dkfid: 'q19-months', page_8w2qbu: 'q22-last' };

const browser = await chromium.launch();
const viewports = [
  { name: '320', viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: '390', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: '1280', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
];

for (const vp of viewports) {
  const context = await browser.newContext({ ...vp, reducedMotion: 'no-preference' });
  let leadMode = 'ok';
  await context.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/config') return json(200, { ok: true, meta: { enabled: false, pixel_id: null }, turnstile_site_key: null });
    if (p === '/api/events') return json(202, { ok: true });
    if (p === '/api/leads') {
      if (leadMode === 'fail') return json(503, { ok: false, error: { code: 'STORAGE_UNAVAILABLE', message: 'x' }, request_id: 'shot' });
      return json(200, { ok: true, result: 'accepted', event_id: 'lead-00000000-0000-4000-8000-000000000000', request_id: 'shot' });
    }
    return json(404, { ok: false });
  });
  const page = await context.newPage();
  await page.clock.install();
  const shot = async (name) => {
    await page.waitForTimeout(50);
    await page.screenshot({ path: join(outDir, `${name}-${vp.name}.png`), fullPage: true, animations: 'disabled' });
    console.log(`saved ${name}-${vp.name}.png`);
  };
  const tick = (ms) => page.clock.runFor(ms);

  await page.goto(`${base}/`);
  await page.getByTestId('start-yes').waitFor();
  await tick(800);
  await shot('01-start');
  await page.getByTestId('start-yes').click();
  await tick(400);

  for (let i = 0; i < 25; i++) {
    if (new URL(page.url()).pathname === '/email') break;
    const q = page.getByTestId('question');
    await q.waitFor();
    const id = await q.getAttribute('data-question-id');
    const value = WALK[id];
    if (!value) throw new Error(`no walk value for ${id}`);
    if (SHOOT[id]) await shot(`02-${SHOOT[id]}`);
    await page.getByTestId(`option-${value}`).click();
    if (id === 'receiving_ben') {
      await tick(60);
      await shot('02-q01-selected');
    }
    await tick(400);
  }

  await page.getByTestId('email-input').waitFor();
  await tick(400);
  await shot('03-email');
  await page.getByTestId('email-submit').click();
  await tick(100);
  await shot('03-email-error');
  await page.getByTestId('email-input').fill('ada.sample@gmial.com');
  await tick(100);
  await shot('03-email-suggestion');
  await page.getByTestId('email-input').fill('ada.sample@example.com');
  await page.getByTestId('email-submit').click();
  await page.getByTestId('contact-submit').waitFor();
  await tick(400);
  await shot('04-contact');
  await page.getByTestId('contact-submit').click();
  await tick(100);
  await shot('04-contact-errors');
  await page.getByTestId('first-name-input').fill('Ada');
  await page.getByTestId('last-name-input').fill('Sample');
  await page.getByTestId('phone-input').pressSequentially('2125550142');
  await tick(100);
  await shot('04-contact-filled');
  leadMode = 'fail';
  await page.getByTestId('contact-submit').click();
  for (let i = 0; i < 12; i++) await tick(1000);
  await page.getByTestId('submit-error').waitFor();
  await shot('04-contact-submit-error');
  leadMode = 'ok';
  await page.getByTestId('submit-retry').click();
  await page.getByTestId('result').waitFor();
  await tick(1300);
  await shot('05-result-checking');
  for (let i = 0; i < 8; i++) await tick(1000);
  await shot('05-result-done');

  for (const legal of ['privacy', 'terms']) {
    await page.goto(`${base}/${legal}`);
    await tick(400);
    await shot(`06-${legal}`);
  }

  // Offline banner on the start screen.
  await page.goto(`${base}/`);
  await page.getByTestId('start-yes').waitFor();
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await tick(400);
  await shot('07-offline');
  await context.setOffline(false);
  await context.close();
}

await browser.close();
server.close();
