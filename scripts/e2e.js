// Live end-to-end run: real browser, real Stellar testnet, no stubs.
// Needs PROOFMATCH_SECRET and PROOFMATCH_CONTRACT (see README). BASE_URL=https://... tests a deployment instead.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let base = process.env.BASE_URL, server;
if (!base) {
  process.env.PORT ||= '3210';
  const { handlerFromEnv } = await import('../app/handler.js');
  server = createServer(handlerFromEnv()).listen(process.env.PORT);
  base = `http://localhost:${process.env.PORT}`;
}
const browser = await chromium.launch(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {});
const problems = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${s}`);
const watch = (page) => {
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 40[14]/.test(m.text())) problems.push(`console: ${m.text()}`); });
};
async function check(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 0) problems.push(`${name}: scrolls sideways by ${wide}px`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}
try {
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await phone.newPage(); watch(page);
  const sent = []; page.on('request', (r) => { if (r.url().startsWith(base)) sent.push(r.url() + (r.postData() || '')); });

  await page.goto(base); await check(page, 'landing-phone');
  await page.getByRole('link', { name: 'Make a proof' }).first().click();
  await page.getByRole('heading', { name: 'Sign in with your wallet' }).waitFor(); await check(page, 'signin-phone');
  step('landing -> sign-in');

  await page.getByRole('button', { name: /test wallet/ }).click();
  await page.locator('#make').waitFor({ timeout: 60_000 });
  const balance = (await page.locator('#balance').textContent()).split(' ')[0];
  assert.equal(balance, '10,000'); await check(page, 'make-phone');
  step(`signed in with a funded test wallet (${balance} XLM)`);

  await page.fill('#amount', 'abc'); await page.click('#go');
  await page.getByText('Enter an amount above 0').waitFor();
  await page.fill('#amount', '1,5'); await page.click('#go'); await page.getByText('Use a dot for decimals').waitFor();
  await page.fill('#amount', '10,001'); await page.getByRole('button', { name: 'Prove at least 10,001 XLM' }).waitFor(); await page.click('#go');
  await page.getByText('holds less than 10,001 XLM').waitFor({ timeout: 40_000 });
  step('bad and too-large amounts are explained');

  const note = 'José, deal 42';
  await page.fill('#amount', '5000'); await page.fill('#note', note); await page.click('#go');
  await page.locator('#done').waitFor({ timeout: 90_000 }); await check(page, 'done-phone');
  const link = await page.locator('#done-link').getAttribute('href');
  step(`proof verified on-chain: ${link}`);

  await page.reload(); await page.locator('#proofs a').waitFor();
  assert.equal(await page.locator('#proofs a').getAttribute('href'), new URL(link).pathname); await check(page, 'history-phone');
  step('still signed in after reload, proof is in the list');

  const account = await page.locator('#account').getAttribute('title');
  assert.ok(!sent.some((x) => x.includes('10000') || x.includes('10,000')), 'browser sent the balance to our server');

  const other = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const viewer = await other.newPage(); watch(viewer);
  let opened = await viewer.goto(link);
  if (opened.status() === 503) { // the page asks people to try again when Stellar does not answer, so do that once, and say so
    await viewer.getByText('Try again in a minute').waitFor(); await sleep(5000);
    const i = problems.findIndex((p) => p.includes('503')); if (i >= 0) problems.splice(i, 1);
    step('NOTE: Stellar did not answer, got the try-again page; reloading once'); opened = await viewer.reload();
  }
  assert.equal(opened.status(), 200);
  await viewer.getByRole('heading', { name: 'Held at least 5,000 XLM' }).waitFor();
  const html = await viewer.content();
  assert.ok(html.includes(note), 'note survives the chain');
  assert.ok(!html.includes(account) && !html.includes('10,000'), 'share page leaks the account or balance');
  await check(viewer, 'share-desktop');
  await viewer.setViewportSize({ width: 375, height: 812 }); await check(viewer, 'share-phone');
  step('a stranger opens the link: amount and note shown, no balance, no account');

  assert.equal((await viewer.goto(`${base}/v/${'0'.repeat(64)}`)).status(), 404); await check(viewer, 'missing-phone');
  await viewer.setViewportSize({ width: 1280, height: 800 });
  await viewer.goto(base); await check(viewer, 'landing-desktop'); await viewer.goto(`${base}/app`); await viewer.locator('#signin').waitFor(); await check(viewer, 'signin-desktop');

  await page.fill('#amount', '10,001'); // leftover text must not break the next sign-in
  await page.click('#signout'); await page.locator('#signin').waitFor();
  assert.equal((await phone.request.post(`${base}/api/proofs`, { data: { threshold: '1' } })).status(), 401);
  step('signed out: proving is refused');
  await page.getByRole('button', { name: /test wallet/ }).click(); await page.locator('#make').waitFor({ timeout: 60_000 });
  assert.equal(await page.inputValue('#amount'), '10000');
  step('signed back in with the same wallet');
  const health = await phone.request.get(`${base}/api/health`); assert.equal(health.status(), 200);
  assert.deepEqual(problems, []);
  step('PASS');
} catch (e) { console.error('FAIL', e.message, problems); process.exitCode = 1; }
await browser.close(); server?.close(); setTimeout(() => process.exit(), 100);
