// Live run: real browser, real Stellar testnet, no stubs. Three jobs at once, each with a worker on a phone and a client on a laptop.
// Needs PROOFMATCH_CONTRACT. BASE_URL=https://... tests a deployment instead.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let base = process.env.BASE_URL, server;
if (!base) {
  process.env.PORT ||= '3210'; base = process.env.PUBLIC_ORIGIN = `http://localhost:${process.env.PORT}`;
  const { handlerFromEnv } = await import('../app/handler.js');
  server = createServer(handlerFromEnv()).listen(process.env.PORT, '127.0.0.1');
}
const browser = await chromium.launch({ channel: process.env.CHANNEL, executablePath: process.env.BROWSER });
let hiccups = 0; // server errors while Stellar is slow: the page must cope, and the steps below prove whether it did
const problems = [], t0 = Date.now(), step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${s}`);
const person = async (name, opts) => {
  const c = await browser.newContext(opts); c.setDefaultTimeout(60_000); const p = await c.newPage();
  p.on('dialog', (d) => d.accept()); p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => { if (/status of 50\d/.test(m.text())) hiccups++; else if (m.type() === 'error' && !/status of 40[49]/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
  return p;
};
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const testWallet = (p) => p.locator('[data-wallet=test]').click();
const balance = async (a, tries = 5) => { // a dropped connection here says nothing about the product
  try { return Number((await (await fetch(`https://horizon-testnet.stellar.org/accounts/${a}`, { signal: AbortSignal.timeout(10_000) })).json()).balances.find((b) => b.asset_type === 'native').balance); } catch (e) { if (tries === 1) throw e; await new Promise((r) => setTimeout(r, 1500)); return balance(a, tries - 1); }
};
const phone = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, laptop = { viewport: { width: 1280, height: 800 } };
async function ask(p, job, steps, period) {
  await p.goto(`${base}/app`); await p.fill('#note', job); await p.fill('#amount', '100'); await p.fill('#steps', String(steps)); await p.check(`[name=period][value="${period}"]`, { force: true });
  await p.click('#go'); await testWallet(p); await p.waitForURL('**/j/*'); return new URL(p.url()).pathname;
}
const press = async (p, action, sure = true) => { await p.locator(`[data-act=${action}]:enabled`).click({ timeout: 170_000 }); if (sure) await p.click('#sure-yes'); };
const first = async (p, action, sure) => { await press(p, action, sure); await testWallet(p); }; // the first press on a page also picks the wallet
const sees = (p, name) => p.getByRole('heading', { name }).waitFor({ timeout: 90_000 });
const wallet = (p, who) => p.locator('#job').getAttribute(`data-${who}`);

async function happy() {
  const worker = await person('worker', phone), client = await person('client', laptop);
  await worker.goto(base); await shot(worker, 'landing-phone'); await client.goto(base); await shot(client, 'landing-laptop');
  const url = await ask(worker, 'Website for José, live', 2, 259_200); step('worker has a link');
  await client.goto(base + url); await first(client, 'start'); await sees(client, 'Step 1 of 2'); step('client said yes once');
  await sees(worker, 'Work. Step 1 of 2 is funded.'); await worker.locator('body.go').waitFor(); await shot(worker, 'work-phone'); step('the worker’s page turned green by itself');
  const who = await wallet(client, 'worker'), before = await balance(who);
  await first(worker, 'deliver', false); await sees(worker, 'Work. Step 2 of 2 is funded.'); step('step 1 handed over; step 2 funded itself with only the worker signing');
  const afterFee = await balance(who); assert.ok(before - afterFee < 1);
  await sees(client, 'Happy with step 1?'); await shot(client, 'approve-laptop'); await press(client, 'approve'); await sees(client, 'Step 2 of 2');
  assert.equal(Math.round((await balance(who) - afterFee) * 1e7), 100 * 1e7); step('client approved: exactly 100 XLM arrived');
  await press(worker, 'deliver', false); await sees(client, 'Happy with step 2?'); await press(client, 'approve'); await sees(client, 'Done. 200 XLM went to the worker.'); step('job finished');
}
async function quiet() {
  const worker = await person('worker2', phone), client = await person('client2', laptop);
  const url = await ask(worker, 'Client goes quiet', 3, 120); await client.goto(base + url); await first(client, 'start'); await sees(client, 'Step 1 of 3'); await client.close();
  await sees(worker, 'Work. Step 1 of 3'); await first(worker, 'deliver', false); await sees(worker, 'Work. Step 2 of 3'); const t = Date.now();
  await press(worker, 'settle', false); assert.ok(Date.now() - t > 100_000); await worker.getByText('Step 3 isn’t funded yet').waitFor(); await shot(worker, 'quiet-phone'); step('silence paid step 1 and bought nothing more');
}
async function argue() {
  const worker = await person('worker3', phone), client = await person('client3', laptop);
  const url = await ask(worker, 'Client is unhappy', 1, 120); await client.goto(base + url); await first(client, 'start'); await sees(client, 'Step 1 of 1');
  await sees(worker, 'Work. Step 1 of 1'); await first(worker, 'deliver', false); await sees(client, 'Happy with step 1?'); await press(client, 'object'); await sees(client, 'Step 1 is on hold.');
  await sees(worker, 'Stop work.'); await worker.locator('body.halt').waitFor(); await shot(worker, 'objection-phone'); step('objection: the worker’s page turned red');
  const who = await wallet(client, 'worker'), before = await balance(who); await press(client, 'settle', false); await sees(client, 'Done. 50 XLM went to the worker.');
  assert.equal(Math.round((await balance(who) - before) * 1e7), 50 * 1e7); step('nobody gave way: split, exactly 50 XLM each');
}
const out = await Promise.allSettled([happy(), quiet(), argue()]);
for (const o of out) if (o.reason) problems.push(o.reason.message.split('\n').slice(0, 4).join(' '));
if (hiccups) console.log(`Stellar did not answer ${hiccups} page requests`);
if (problems.length) { console.error('FAIL', problems); process.exitCode = 1; } else step('PASS');
await browser.close(); server?.close(); setTimeout(() => process.exit(), 100);
