// PART=0, 1 or 2 runs a third of them; ONLY=<words> runs matching ones; PHONE=1 uses a small phone.
// The real pages in a real browser, with an in-memory contract instead of Stellar. Signing is real.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Account, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createHandler } from '../app/handler.js';
import { encode } from '../app/terms.js';

let deals, planned, late, down, slow, stall, skip, hang, lag, poor;
const coded = (code) => Object.assign(new Error(code), { code });
const chain = {
  token: async () => 'C', exists: async () => true,
  get: async (t) => { if (stall) await new Promise((r) => setTimeout(r, stall)); if (down) throw new Error('down'); const d = deals.get(encode(t)), copy = d ? { ...d } : null; if (lag) { const ms = lag; lag = 0; await new Promise((r) => setTimeout(r, ms)); } return copy; },
  async prepare(action, who, terms) {
    const id = encode(terms), d = deals.get(id);
    if (action === 'lock' && d) throw coded('already_locked');
    if (poor) throw coded('not_enough');
    const tx = new TransactionBuilder(new Account(who, '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(Operation.bumpSequence({ bumpTo: String(planned.size + 2) })).setTimeout(300).build();
    planned.set(Buffer.from(tx.hash()).toString('hex'), { action, who, id, terms });
    return tx.toXDR();
  },
  async submit(x) {
    const tx = TransactionBuilder.fromXDR(x, Networks.TESTNET), hash = Buffer.from(tx.hash()).toString('hex'), { action, who, id, terms } = planned.get(hash), d = deals.get(id);
    assert.equal(tx.signatures.length, 1);
    const run = () => { if (action === 'lock') deals.set(id, { client: who, due: Math.floor(Date.now() / 1000) + (late ? -20 : terms.period), status: 'locked' }); else d.status = { release: 'paid', collect: 'paid', object: 'objected', give_back: 'returned' }[action]; };
    if (action === 'cheat') return { result: 'refused', hash };
    if (['release', 'object'].includes(action) && who !== d.client) return { result: 'refused', hash };
    if (slow) { if (slow !== 'never') setTimeout(run, 500); return { result: 'pending', hash }; }
    run(); if (hang) await new Promise((r) => setTimeout(r, hang)); return { result: 'done', hash };
  },
};
let handler; const srv = createServer((q, r) => handler(q, r)).listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await chromium.launch(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {});
const person = async (opts = {}) => {
  const c = await browser.newContext(opts); c.setDefaultTimeout(15_000); const p = await c.newPage();
  p.problems = []; p.on('pageerror', (e) => p.problems.push(e.message)); p.on('dialog', (d) => d.accept());
  return p;
};
const shot = async (p, name) => { if (process.env.SHOTS) { await p.waitForTimeout(700); await p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); } };
const testWallet = (p) => p.locator('[data-wallet=test]').click();
const press = async (p, action, confirm = true) => { await p.click(`[data-act=${action}]`); if (confirm) await p.click('#sure-yes'); };
async function ask(p, note = 'Logo design', amount = '500') {
  await p.goto(`${base}/app`); await p.fill('#note', note); await p.fill('#amount', amount); await p.click('#go'); await testWallet(p);
  await p.waitForURL('**/p/*'); return new URL(p.url()).pathname;
}
const lock = async (p, url) => { await p.goto(base + url); await press(p, 'lock'); await testWallet(p); await p.locator('[data-act=release], [data-act=collect]').first().waitFor(); };
const connect = async (p, who = 'test') => { await p.click('[data-act=identify]'); await p.locator(`[data-wallet=${who}]`).click(); };
const only = () => [...deals.values()][0], soon = () => { only().due = Math.floor(Date.now() / 1000) + 2; };
const cases = [], test = (name, fn) => cases.push([name, fn]);

test('worker asks, client locks, the worker’s open page turns green by itself', async (worker, client) => {
  const url = await ask(worker); await worker.getByText('Don’t start work yet').waitFor(); await shot(worker, 'waiting-worker');
  await client.goto(base + url); await client.getByText('Only lock it if you know who sent this').waitFor(); await shot(client, 'waiting-client');
  assert.ok(!(await client.getByText('Don’t start work yet').count()), 'the client is not given the worker’s advice');
  await client.click('[data-act=lock]'); await client.getByText('it stays locked for good').first().waitFor(); await shot(client, 'review');
  await client.click('#sure-yes'); await client.locator('#wallets').waitFor(); await shot(client, 'wallets'); await testWallet(client); await client.locator('body.locked [data-act=release]').waitFor(); await shot(client, 'locked-client');
  await worker.locator('body.yours.locked').waitFor(); await worker.getByRole('heading', { name: '500 XLM is locked for you' }).waitFor(); await shot(worker, 'locked-worker');
  assert.match(await worker.locator('#live').textContent(), /^Locked\. 500 XLM is locked for you$/);
  assert.equal(await worker.locator('[data-act=release]').count(), 0, 'the worker is not offered the client’s buttons');
  const file = worker.waitForEvent('download'); await worker.click('[data-remind]'); assert.equal((await file).suggestedFilename(), 'collect-your-pay.ics');
  await press(client, 'release'); await client.locator('body.paid').waitFor(); await shot(client, 'paid-client'); assert.equal(await client.locator('body.yours').count(), 0, 'green is for the person being paid');
});
test('nothing is locked without the review step', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url);
  await client.click('[data-act=lock]'); await client.click('#sure [data-close]'); await client.click('[data-act=lock]'); await client.keyboard.press('Escape');
  await client.waitForTimeout(200); assert.equal(deals.size, 0); assert.ok(await client.locator('[data-act=lock]').isEnabled()); assert.ok(!(await client.locator('#wallets').isVisible()));
});
test('a lookalike link that pays someone else is never green, and says so', async (worker, scammer) => {
  await ask(worker); const fake = await ask(scammer); await scammer.evaluate(() => localStorage.clear()); await lock(scammer, fake);
  await worker.goto(base + fake); await worker.locator('#deal').getByText('This doesn’t pay any wallet you’ve used').waitFor(); assert.equal(await worker.locator('body.yours').count(), 0); await shot(worker, 'locked-stranger');
});
test('someone we don’t know sees no green until they connect the wallet it pays', async (worker, client, other) => {
  const url = await ask(worker); await lock(client, url); await other.goto(base + url);
  await other.getByText('Are you the worker? Don’t start yet.').waitFor(); assert.equal(await other.locator('body.yours').count(), 0); await shot(other, 'locked-unknown');
  await connect(other); await other.locator('#deal').getByText('This doesn’t pay any wallet').waitFor();
});
test('cheating is refused, with the record to prove it', async (worker, client) => {
  const url = await ask(worker); await lock(client, url); await client.locator('#deal summary').click(); await press(client, 'cheat', false);
  await client.getByText('Refused. The money didn’t move.').waitFor(); assert.match(await client.locator('#status a').getAttribute('href'), /\/tx\/[0-9a-f]{64}$/); assert.equal(only().status, 'locked');
});
test('freeze, then the worker gives it back', async (worker, client) => {
  const url = await ask(worker); await lock(client, url); await client.click('[data-act=object]'); await client.getByText('This does not refund you').waitFor(); await client.click('#sure-yes');
  await client.locator('body.objected').waitFor(); await shot(client, 'frozen-client'); assert.equal(await client.locator('[data-act=object]').count(), 0);
  await worker.locator('body.objected').waitFor({ timeout: 20_000 }); await shot(worker, 'frozen-worker'); await press(worker, 'give_back'); await testWallet(worker); await worker.locator('body.returned').waitFor(); await shot(worker, 'returned-worker');
});
test('deadline passed: a stranger can trigger the payment', async (worker, client, stranger) => {
  late = true; const url = await ask(worker); await lock(client, url); await worker.reload(); await worker.getByRole('button', { name: 'Collect 500 XLM' }).waitFor(); await shot(worker, 'ready-worker');
  await stranger.goto(base + url); await press(stranger, 'collect', false); await testWallet(stranger); await stranger.locator('body.paid').waitFor();
});
test('offline at the deadline: never claims the client didn’t freeze it', async (worker, client) => {
  const url = await ask(worker); await lock(client, url); soon(); await worker.reload(); await worker.locator('body.yours.locked').waitFor();
  only().status = 'objected'; down = true; await worker.locator('body.checking').waitFor(); await shot(worker, 'checking');
  assert.equal(await worker.locator('[data-act=collect]').count(), 0); down = false; await worker.locator('body.objected').waitFor({ timeout: 10_000 });
});
test('out of touch for a while: the green goes, and the page says when it last knew', async (worker, client) => {
  const url = await ask(worker); await lock(client, url); await worker.reload(); await worker.locator('body.yours.locked').waitFor(); down = true;
  await worker.evaluate(() => { const real = Date.now; Date.now = () => real() + 60_000; }); await worker.locator('#deal').getByText('We can’t reach Stellar').waitFor(); assert.match(await worker.locator('#live').textContent(), /We can’t reach Stellar/); assert.match(await worker.title(), /^Unconfirmed: /); assert.equal(await worker.locator('body.yours').count(), 0);
});
test('the wrong wallet is caught before anything is sent', async (worker, client, other) => {
  const url = await ask(worker); await lock(client, url); const owner = only().client;
  await other.goto(base + url); await other.evaluate((a) => localStorage.setItem('pm:me', JSON.stringify([a])), owner); await other.reload(); const before = planned.size;
  await press(other, 'object'); await testWallet(other); await other.getByText('This isn’t the wallet that locked the money').waitFor(); assert.equal(planned.size, before);
  await press(other, 'object'); await other.locator('#wallets').waitFor(); // and another can be chosen
});
test('a wallet window that never answers can be cancelled', async (worker, client) => {
  const url = await ask(worker); await client.addInitScript(() => { window.open = () => null; }); await client.goto(base + url);
  await press(client, 'lock'); await client.locator('[data-wallet=albedo]').click(); await client.click('#cancel'); await client.getByText('Cancelled. Nothing was sent.').waitFor();
  await press(client, 'lock'); await testWallet(client); await client.locator('body.locked [data-act=release]').waitFor();
});
test('one person can play both sides in one browser', async (p) => {
  await ask(p); await p.click('[data-act=lock]'); await p.click('#sure-yes'); await p.locator('#wallets').waitFor(); await testWallet(p); await p.locator('body.yours.locked').waitFor();
  await press(p, 'release'); await p.locator('body.yours.paid').waitFor();
});
test('slow network: says wait, holds the buttons, then updates', async (worker, client) => {
  slow = true; const url = await ask(worker); await client.goto(base + url); await press(client, 'lock'); await testWallet(client);
  await client.getByText('Don’t send it again').waitFor(); assert.ok(await client.locator('[data-act=lock]').isDisabled()); await client.locator('body.locked [data-act=release]').waitFor(); await client.getByText('Don’t send it again').waitFor({ state: 'hidden' });
});
test('a transaction that never lands: you can try again, but only once it can’t land any more', async (worker, client) => {
  slow = 'never'; const url = await ask(worker); await client.goto(base + url); await press(client, 'lock'); await testWallet(client); await client.getByText('Don’t send it again').waitFor();
  skip = 200; await client.waitForTimeout(4500); assert.ok(await client.getByText('Don’t send it again').isVisible()); skip = 400; await client.getByText('It didn’t go through').waitFor(); assert.ok(await client.locator('[data-act=lock]').isEnabled());
});
test('already locked while the server is still waiting: the buttons work at once', async (worker, client) => {
  const url = await ask(worker); hang = 15_000; await lock(client, url); await client.locator('[data-act=release]:enabled').waitFor({ timeout: 1500 }); assert.equal(await client.locator('#status').textContent(), '');
});
for (const [how, answer] of [['connection lost', (r) => r.abort()], ['server error', (r) => r.fulfill({ status: 500, json: { error: 'internal' } })]]) test(`${how} right after signing: never says nothing was sent`, async (worker, client) => {
  const url = await ask(worker); await client.route('**/api/submit', async (r) => { await r.fetch(); await answer(r); }); slow = true; await client.goto(base + url); await press(client, 'lock'); await testWallet(client);
  await client.getByText('Don’t send it again').waitFor(); await client.locator('body.locked [data-act=release]').waitFor();
});
test('a status check that hangs does not stop the page from updating', async (worker, client) => {
  await worker.addInitScript(() => { const real = AbortSignal.timeout; AbortSignal.timeout = (ms) => real.call(AbortSignal, ms / 20); }); const url = await ask(worker);
  let hung = 0; await worker.route('**/api/deal/**', (r) => (hung++ ? r.continue() : null)); await lock(client, url); await worker.locator('body.yours.locked').waitFor({ timeout: 15_000 }); assert.ok(hung > 1);
});
test('coming back to the tab again and again does not multiply the status checks', async (worker) => {
  await ask(worker); stall = 300; await worker.evaluate(() => { for (let i = 0; i < 6; i++) document.dispatchEvent(new Event('visibilitychange')); }); await worker.waitForTimeout(1000);
  let n = 0; worker.on('request', (r) => { if (r.url().includes('/api/deal/')) n++; }); await worker.waitForTimeout(9000); assert.ok(n >= 1 && n <= 3, `${n} checks in 9 seconds`);
});
test('before signing, says how the wallet will show the amount', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); await press(client, 'lock'); await client.locator('#wallets-why').getByText('If it shows 5000000000, that means 500 XLM.').waitFor();
});
test('worker opens the link while Stellar is down: the page recovers by itself', async (worker) => {
  const url = await ask(worker); down = true; await worker.goto(base + url); await worker.getByText('We could not check this payment').first().waitFor(); down = false; await worker.getByText('Don’t start work yet').waitFor();
});
test('a slow old answer never turns a frozen payment green again', async (worker, client) => {
  const url = await ask(worker); await lock(client, url); await worker.locator('body.yours.locked').waitFor(); const look = () => worker.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  lag = 2500; await look(); await worker.waitForTimeout(400); only().status = 'objected'; await look(); await worker.locator('body.objected').waitFor();
  let green = false; for (let i = 0; i < 35; i++) { green ||= !!(await worker.locator('body.locked').count()); await worker.waitForTimeout(100); } assert.equal(green, false);
});
test('ready: checks at a calm pace, not every second', async (worker, client) => {
  late = true; const url = await ask(worker); await lock(client, url); await worker.reload(); await worker.locator('body.yours.ready').waitFor();
  let n = 0; worker.on('request', (q) => { if (q.url().includes('/api/deal/')) n++; }); await worker.waitForTimeout(9000); assert.ok(n <= 2, `${n} checks in 9 seconds`);
});
test('sent and still waiting: survives a reload, and nothing on the page can replace the warning', async (worker, client) => {
  slow = 'never'; const url = await ask(worker); await client.goto(base + url); await press(client, 'lock'); await testWallet(client); await client.getByText('Don’t send it again').waitFor();
  assert.ok(await client.locator('[data-act=identify]').isDisabled()); await client.reload(); await client.getByText('Don’t send it again').waitFor(); assert.ok(await client.locator('[data-act=lock]').isDisabled());
  only() ?? deals.set(url.slice(3), { client: 'G', due: Math.floor(Date.now() / 1000) + 999, status: 'locked' }); await client.getByText('Don’t send it again').waitFor({ state: 'hidden' }); await client.reload(); await client.locator('body.locked').waitFor(); assert.equal(await client.locator('#status').textContent(), '');
});
test('not enough money: the next try lets you choose another wallet', async (worker, client) => {
  const url = await ask(worker); poor = true; await client.goto(base + url); await press(client, 'lock'); await testWallet(client); await client.getByText('doesn’t have enough').waitFor();
  poor = false; await press(client, 'lock'); await client.locator('#wallets').waitFor(); await testWallet(client); await client.locator('[data-act=release]').waitFor();
});
test('blocked storage: refuses a test wallet that would be lost', async (p) => {
  await p.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('blocked'); }; }); await p.goto(`${base}/app`); await p.fill('#note', 'Job'); await p.fill('#amount', '5'); await p.click('#go'); await testWallet(p);
  await p.getByText('won’t save a test wallet').waitFor();
});
test('buttons work at once even when Stellar answers slowly', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); stall = 6000; await client.click('[data-act=lock]', { timeout: 1500 }); await client.locator('#sure').waitFor({ timeout: 1500 }); stall = 0;
});
test('form: mistakes are explained next to the field, links show their status', async (p) => {
  await p.goto(`${base}/app`); await p.click('#go'); await p.locator('#amount-err').getByText('Enter an amount').waitFor(); assert.equal(await p.evaluate(() => document.activeElement.id), 'amount');
  await p.fill('#amount', '1,5'); await p.click('#go'); await p.getByText('Use a dot for decimals').waitFor(); await p.fill('#amount', '5'); await p.click('#go'); await p.locator('#note-err').getByText('Say what the job is').waitFor(); await shot(p, 'form-error');
  await p.fill('#note', 'see evil.com'); await p.click('#go'); await testWallet(p); await p.locator('#note-err').getByText('Links are not allowed').waitFor();
  const url = await ask(p, 'Job'); await p.goto(`${base}/app`); assert.equal(await p.locator('#links a').getAttribute('href'), url); await p.locator('#links').getByText('Not locked yet').waitFor(); await shot(p, 'form');
});
test('keyboard only: visible focus, nothing lost, and no locking by pressing Enter twice', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); const on = () => client.evaluate(() => document.activeElement.dataset.act ?? document.activeElement.id ?? '');
  const lockButton = client.locator('[data-act=lock]'); await client.locator('[data-act=lock]:enabled').waitFor(); await client.keyboard.press('Tab'); await lockButton.focus();
  assert.equal(await lockButton.evaluate((b) => getComputedStyle(b).outlineColor), 'rgb(20, 33, 61)');
  await client.keyboard.press('Enter'); await client.locator('#sure').waitFor(); assert.equal(await on(), 'sure-t'); await client.keyboard.press('Enter'); assert.ok(await client.locator('#sure').isVisible());
  await client.keyboard.press('Escape'); assert.equal(await on(), 'lock');
  await client.keyboard.press('Enter'); await client.click('#sure-yes'); await client.locator('#wallets').waitFor(); await client.keyboard.press('Escape'); await client.waitForTimeout(200); assert.equal(await on(), 'lock', 'cancelling the wallet returns to the button');
  await press(client, 'lock'); await testWallet(client); await client.locator('[data-act=release]:enabled').waitFor(); assert.equal(await client.evaluate(() => document.activeElement.tagName), 'H1');
  only().status = 'objected'; await client.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await client.locator('body.objected').waitFor(); assert.equal(await client.evaluate(() => document.activeElement.tagName), 'H1', 'still on the heading after the page changes');
});
test('a question about the old state closes when the payment changes', async (worker, client, other) => {
  const url = await ask(worker); await other.goto(base + url); await other.click('[data-act=lock]'); await other.locator('#sure').waitFor(); await lock(client, url);
  await other.locator('body.locked').waitFor(); assert.ok(!(await other.locator('#sure').isVisible())); assert.match(await other.locator('#live').textContent(), /^Locked\./);
});
test('text at twice the size still fits a phone', async (p) => {
  await p.setViewportSize({ width: 375, height: 667 }); const url = await ask(p);
  for (const path of ['/', '/app', url]) { await p.goto(base + path); await p.evaluate(() => { document.documentElement.style.fontSize = '200%'; }); const over = await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => !e.closest('.bolt,.sr,dialog') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80))); assert.deepEqual(over, [], path); }
});
test('landing page: lock it, fail to steal it, start over', async (p) => {
  await p.goto(base); await shot(p, 'landing'); await p.click('#try-go'); await p.locator('body.yours.locked').waitFor(); await shot(p, 'landing-locked'); await p.click('#try-go');
  await p.getByText('Refused, and on a real one').waitFor(); await p.click('#try-reset'); assert.equal(await p.locator('body.yours').count(), 0);
});
test('no sideways scrolling at 320 px, even with a huge amount and a long job', async (p) => {
  await p.setViewportSize({ width: 320, height: 640 }); const url = await ask(p, 'W'.repeat(60), '1,844,674,407,370.9551615');
  for (const path of ['/', '/app', url]) { await p.goto(base + path); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path); }
});

const results = [];
for (const [name, fn] of cases.filter(([n], i) => (!process.env.ONLY || n.includes(process.env.ONLY)) && (!process.env.PART || i % 3 === Number(process.env.PART)))) {
  deals = new Map(); planned = new Map(); late = down = slow = stall = hang = lag = poor = false; skip = 0; handler = createHandler({ contract: 'C'.repeat(56), chain, origin: base, clock: () => Date.now() + skip * 1000 });
  const size = process.env.PHONE ? { viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : {};
  const people = [await person(size), await person(size), await person(size)];
  try { await fn(...people); assert.deepEqual(people.flatMap((p) => p.problems), []); results.push(true); console.log(`ok    ${name}`); } catch (e) { results.push(false); console.log(`FAIL  ${name}\n${e.message}`); }
  await Promise.all(people.map((p) => p.context().close()));
}
await browser.close(); srv.close(); setTimeout(() => process.exit(results.every(Boolean) ? 0 : 1), 50);
