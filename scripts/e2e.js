// Live run: real browser, real Stellar testnet, no stubs. Two people: a worker on a phone, a client on a laptop.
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
const browser = await chromium.launch(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {});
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
const balance = async (a) => Number((await (await fetch(`https://horizon-testnet.stellar.org/accounts/${a}`)).json()).balances.find((b) => b.asset_type === 'native').balance);
const phone = { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, laptop = { viewport: { width: 1280, height: 800 } };
async function ask(p, job, period) {
  await p.goto(`${base}/app`); await p.fill('#note', job); await p.fill('#amount', '500'); if (period) await p.check(`[name=period][value="${period}"]`, { force: true });
  await p.click('#go'); await testWallet(p); await p.waitForURL('**/p/*'); return new URL(p.url()).pathname;
}
const press = async (p, action) => { await p.click(`[data-act=${action}]`); await p.click('#sure-yes'); };
async function lock(p, url) { await p.goto(base + url); await press(p, 'lock'); await testWallet(p); await p.locator('[data-act=release]:enabled, [data-act=collect]:enabled').first().waitFor(); }

async function story() {
  const worker = await person('worker', phone), client = await person('client', laptop);
  await worker.goto(base); await shot(worker, 'landing-phone'); await client.goto(base); await shot(client, 'landing-laptop');
  await worker.goto(`${base}/app`); await worker.locator('#ask').waitFor(); await shot(worker, 'ask-phone');
  const url = await ask(worker, 'Logo for José, deal 42'); await worker.getByText('Don’t start work yet').waitFor(); await shot(worker, 'waiting-phone'); step('worker has a link');
  await client.goto(base + url); await shot(client, 'waiting-laptop');
  await lock(client, url); step('client locked 500 XLM');
  await worker.locator('body.yours.locked').waitFor(); await worker.getByRole('heading', { name: '500 XLM is locked for you' }).waitFor(); await shot(worker, 'locked-phone'); await shot(client, 'locked-laptop'); step('the worker’s page turned green by itself');
  await client.locator('#deal summary').click(); await client.click('[data-act=cheat]'); await client.getByText('Refused. The money didn’t move.').waitFor(); await shot(client, 'refused-laptop');
  const hash = (await client.locator('#status a').getAttribute('href')).split('/').at(-1);
  const tx = await (await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`)).json();
  assert.equal(tx.successful, false); assert.ok(await client.locator('body.locked').count()); step(`cheating: refused on-chain, tx ${hash}`);
  const who = await client.locator('#deal').getAttribute('data-worker'), before = await balance(who);
  await press(client, 'release'); await client.locator('body.paid').waitFor(); await shot(client, 'paid-laptop');
  assert.equal(await balance(who) - before, 500); step('client paid: the worker has exactly 500 XLM more');
}
async function silence() {
  const worker = await person('worker2', phone), client = await person('client2', laptop), stranger = await person('stranger', laptop);
  const url = await ask(worker, 'Client goes quiet', 120); await lock(client, url); const locked = Date.now();
  await stranger.goto(base + url); await stranger.locator('[data-act=collect]').waitFor({ timeout: 170_000 }); await shot(stranger, 'ready-laptop');
  assert.ok(Date.now() - locked > 100_000); step('deadline passed without a freeze');
  await stranger.click('[data-act=collect]'); await testWallet(stranger); await stranger.locator('body.paid').waitFor(); step('a stranger triggered the payment to the worker');
}
async function dispute() {
  const worker = await person('worker3', phone), client = await person('client3', laptop);
  const url = await ask(worker, 'Client is unhappy'); await lock(client, url);
  await press(client, 'object'); await client.locator('body.objected').waitFor(); await shot(client, 'frozen-laptop'); step('client froze it');
  await worker.goto(base + url); await press(worker, 'give_back'); await testWallet(worker); await worker.locator('body.returned').waitFor(); step('worker gave it back');
}
const out = await Promise.allSettled([story(), silence(), dispute()]);
for (const o of out) if (o.reason) problems.push(o.reason.message.split('\n').slice(0, 4).join(' '));
if (hiccups) console.log(`Stellar did not answer ${hiccups} page requests`);
if (problems.length) { console.error('FAIL', problems); process.exitCode = 1; } else step('PASS');
await browser.close(); server?.close(); setTimeout(() => process.exit(), 100);
