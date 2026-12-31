// PART=0 to 3 runs a quarter of them; ONLY=<words> runs matching ones; PHONE=1 uses a small phone.
// The real pages in a real browser, with an in-memory contract instead of Stellar. Signing is real.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Account, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createHandler } from '../app/handler.js';
import { encode } from '../app/terms.js';

import { rules } from './rules.js';

let jobs, planned, broke, down, slow, stall, skip, hang, lag, poor, behind, ledger, unfunded;
const coded = (code) => Object.assign(new Error(code), { code }), clock = () => Math.floor(Date.now() / 1000) + skip;
const chain = {
  token: async () => 'C', exists: async () => !unfunded,
  get: async (t) => { if (stall) await new Promise((r) => setTimeout(r, stall)); if (down) throw new Error('down'); const j = jobs.get(encode(t)), copy = { job: j ? { ...j } : null, ledger: behind ? 1 : ++ledger }; if (lag) { const ms = lag; lag = 0; await new Promise((r) => setTimeout(r, ms)); } return copy; },
  async prepare(action, who, terms, step) {
    const id = encode(terms); if (poor) throw coded('not_enough');
    rules(action, who, terms, jobs.get(id) ?? null, clock(), broke, true, step); // the real one runs the call first too
    const tx = new TransactionBuilder(new Account(who, '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(Operation.bumpSequence({ bumpTo: String(planned.size + 2) })).setTimeout(300).build();
    planned.set(Buffer.from(tx.hash()).toString('hex'), { action, who, id, terms, step });
    return tx.toXDR();
  },
  async submit(x) {
    const tx = TransactionBuilder.fromXDR(x, Networks.TESTNET), hash = Buffer.from(tx.hash()).toString('hex'), { action, who, id, terms, step } = planned.get(hash);
    assert.equal(tx.signatures.length, 1);
    const run = () => jobs.set(id, rules(action, who, terms, jobs.get(id) ?? null, clock(), broke, false, step));
    if (slow) { if (slow !== 'never') setTimeout(run, 500); return { result: 'pending', hash }; }
    try { run(); } catch { return { result: 'refused', hash }; }
    if (hang) await new Promise((r) => setTimeout(r, hang)); return { result: 'done', hash };
  },
};
let handler; const srv = createServer((q, r) => handler(q, r)).listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await chromium.launch({ channel: process.env.CHANNEL, executablePath: process.env.BROWSER });
const person = async (opts = {}) => {
  const c = await browser.newContext(opts); c.setDefaultTimeout(15_000); const p = await c.newPage();
  p.problems = []; p.on('pageerror', (e) => p.problems.push(e.message)); p.on('dialog', (d) => d.accept());
  return p;
};
const shot = async (p, name) => { if (process.env.SHOTS) { await p.waitForTimeout(700); await p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); } };
const testWallet = (p) => p.locator('[data-wallet=test]').click();
const press = async (p, action, confirm = true) => { await p.click(`[data-act=${action}]`); if (confirm) await p.click('#sure-yes'); };
async function ask(p, note = 'Website', amount = '100', steps = 3) {
  await p.goto(`${base}/app`); await p.fill('#note', note); await p.fill('#amount', amount); await p.fill('#steps', String(steps)); await p.click('#go'); await testWallet(p);
  await p.waitForURL('**/j/*'); return new URL(p.url()).pathname;
}
const start = async (p, url) => { await p.goto(base + url); await press(p, 'start'); await testWallet(p); await p.locator('[data-act=stop]:enabled').waitFor(); };
const deliver = async (p, first = false) => { await press(p, 'deliver', false); if (first) await testWallet(p); for (let i = 0; i < 80 && only().stage !== 'review'; i++) await p.waitForTimeout(100); };
const connect = async (p, who = 'test') => { await p.click('[data-act=identify]'); await p.locator(`[data-wallet=${who}]`).click(); };
const only = () => [...jobs.values()][0], look = (p) => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))), sees = (p, name) => p.getByRole('heading', { name }).waitFor({ timeout: 17_000 });
const go = (p) => p.locator('body.go').waitFor({ timeout: 17_000 }), halt = (p) => p.locator('body.halt').waitFor({ timeout: 17_000 });
const cases = [], test = (name, fn) => cases.push([name, fn]);

test('the whole happy job: one yes, three steps, green all the way', async (worker, client) => {
  const url = await ask(worker); await worker.getByText('Don’t start work until').waitFor(); await shot(worker, 'waiting-worker');
  await client.goto(base + url); await client.getByText('Only start if you know who sent this').waitFor(); await shot(client, 'waiting-client');
  await client.click('[data-act=start]'); await client.getByText('300 XLM at the very most').waitFor(); await shot(client, 'review-start');
  await client.click('#sure-yes'); await testWallet(client); await sees(client, 'Step 1 of 3 is being worked on.'); await shot(client, 'working-client');
  await sees(worker, 'Work. Step 1 of 3 is funded.'); await go(worker); await shot(worker, 'work-worker');
  await deliver(worker, true); await sees(worker, 'Work. Step 2 of 3 is funded.'); await worker.getByText('Step 1 is with the client').waitFor(); await go(worker); await shot(worker, 'work-while-review');
  assert.equal(await worker.locator('[data-act=deliver]').count(), 0, 'one step in review at a time');
  await sees(client, 'Happy with step 1?'); await shot(client, 'approve-client'); await press(client, 'approve'); await sees(client, 'Step 2 of 3');
  await look(worker); await deliver(worker); await sees(worker, 'Work. Step 3 of 3'); await look(client); await press(client, 'approve'); await sees(client, 'Step 3 of 3');
  await look(worker); await deliver(worker); await sees(worker, 'Wait. Step 3 is with the client.'); assert.equal(await worker.locator('body.go').count(), 0); await shot(worker, 'wait-worker');
  await look(client); await press(client, 'approve'); await sees(client, 'Done. 300 XLM went to the worker.'); await look(worker); await sees(worker, 'Done. You earned 300 XLM.'); await go(worker); await shot(worker, 'done-worker');
  assert.equal(await client.locator('body.go').count(), 0, 'green is for the person being paid');
});
test('the client goes quiet: the step is paid, nothing new is bought, and the worker is told to stop', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await deliver(worker, true); await sees(worker, 'Work. Step 2'); skip = 3 * 86_400 + 20;
  await look(worker); await worker.getByRole('button', { name: 'Collect 100 XLM' }).waitFor(); await press(worker, 'settle', false);
  await worker.getByText('Step 3 isn’t funded yet').waitFor(); await go(worker); await shot(worker, 'quiet-worker'); await deliver(worker); await sees(worker, 'Wait. Step 2'); await worker.getByText('Don’t start step 3').waitFor(); skip *= 2; skip += 20;
  await look(worker); await press(worker, 'settle', false); await sees(worker, 'Stop work. Step 3 isn’t funded.'); await halt(worker); await shot(worker, 'unfunded-worker');
  assert.equal(only().funded, 2); await look(client); await sees(client, 'Step 3 isn’t funded.'); await shot(client, 'unfunded-client'); await press(client, 'resume'); await sees(client, 'Step 3 of 3'); await look(worker); await go(worker);
});
test('an objection: red for the worker, then split in half, then the rest comes back', async (worker, client, stranger) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await deliver(worker, true); await look(client);
  await client.click('[data-act=object]'); await client.getByText('you each get half: 50 XLM').waitFor(); await client.click('#sure-yes'); await sees(client, 'Step 1 is on hold.'); await shot(client, 'objection-client');
  await look(worker); await halt(worker); await sees(worker, 'Stop work. The client isn’t happy with step 1.'); await shot(worker, 'objection-worker'); assert.match(await worker.locator('#live').textContent(), /^Stop work\./);
  skip = 3 * 86_400 + 20; await look(worker); await press(worker, 'settle', false); await worker.locator('body.wrapup').waitFor(); assert.equal(only().earned, '500000000');
  skip *= 2; skip += 20; await look(client); await sees(client, 'Stopped. Step 2 was never handed over.'); await press(client, 'settle', false); await sees(client, 'Ended. 50 XLM went to the worker.');
});
test('an objection can be settled by paying in full, and the job carries on', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await deliver(worker, true); await look(client); await press(client, 'object'); await press(client, 'approve');
  await client.locator('body.wrapup').waitFor(); await press(client, 'resume'); await sees(client, 'Step 2 of 3'); await look(worker); await go(worker); assert.equal(only().earned, '1000000000');
});
test('stop: the worker is told how long there is to hand over', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await press(client, 'stop'); await sees(client, 'Stopped. The worker has'); await shot(client, 'stopped-client');
  await look(worker); await sees(worker, 'Finish up. The client has stopped after step 1.'); assert.equal(await worker.locator('body.go').count(), 0); await shot(worker, 'finish-worker');
  await deliver(worker, true); await sees(worker, 'Wait. Step 1'); await look(client); await press(client, 'approve'); await sees(client, 'Ended. 100 XLM'); assert.equal(only().funded, 1);
});
test('a client whose wallet runs dry: no false green for a step that isn’t funded', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); broke = true; await deliver(worker, true); await sees(worker, 'Wait. Step 1'); await worker.getByText('Don’t start step 2').waitFor();
  assert.equal(await worker.locator('body.go').count(), 0); await look(client); await press(client, 'approve'); await sees(client, 'Step 2 isn’t funded.'); await press(client, 'resume'); await client.getByText('doesn’t have enough').waitFor(); broke = false; await press(client, 'resume'); await testWallet(client); await look(worker); await go(worker);
});
test('coming back after a silence: approving takes nothing more, and says so', async (worker, client) => {
  const url = await ask(worker); await start(client, url); Object.assign(only(), { stage: 'review', flow: 'paused', by: clock() + 999, done: 1, funded: 2 }); await look(client); await client.click('[data-act=approve]'); await client.getByText('Nothing else leaves your wallet').waitFor(); await client.click('#sure-yes');
  await sees(client, 'Step 3 isn’t funded.'); assert.equal(only().funded, 2);
});
test('the other side acts while yours is still on its way: it isn’t taken for yours', async (worker, client) => {
  const url = await ask(worker); await start(client, url); slow = 'never'; await press(client, 'stop'); await client.getByText('Don’t send it again').waitFor();
  Object.assign(only(), { stage: 'review', by: clock() + 999, funded: 2 }); await look(client); await sees(client, 'Happy with step 1?'); assert.ok(await client.getByText('Don’t send it again').isVisible()); assert.ok(await client.locator('[data-act=approve]').isDisabled());
  only().flow = 'stopped'; await look(client); await client.getByText('Don’t send it again').waitFor({ state: 'hidden' });
});
test('the worker leaves: everything held goes back', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await press(worker, 'give_back'); await testWallet(worker); await sees(worker, 'Ended. You earned 0 XLM.'); await look(client); await client.getByText('The worker left the job').waitFor(); assert.equal(await client.locator('[data-act=resume]').count(), 0);
});
test('nothing starts without the review step', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url);
  await client.click('[data-act=start]'); await client.click('#sure [data-close]'); await client.click('[data-act=start]'); await client.keyboard.press('Escape');
  await client.waitForTimeout(200); assert.equal(jobs.size, 0); assert.ok(await client.locator('[data-act=start]').isEnabled()); assert.ok(!(await client.locator('#wallets').isVisible()));
});
test('a lookalike link that pays someone else is never green, and says so', async (worker, scammer) => {
  await ask(worker); const fake = await ask(scammer); await scammer.evaluate(() => localStorage.clear()); await start(scammer, fake);
  await worker.goto(base + fake); await worker.locator('#job').getByText('This doesn’t pay any wallet you’ve used').waitFor(); assert.equal(await worker.locator('body.go').count(), 0); await shot(worker, 'stranger');
});
test('someone we don’t know sees no green until they connect the wallet it pays', async (worker, client, other) => {
  const url = await ask(worker); await start(client, url); await other.goto(base + url);
  await other.getByText('Are you the worker? Don’t start yet.').waitFor(); assert.equal(await other.locator('body.go').count(), 0); await shot(other, 'unknown');
  await connect(other); await other.locator('#job').getByText('This doesn’t pay any wallet').waitFor();
});
test('at the deadline: "yours" only after checking with Stellar past it', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await deliver(worker, true); await worker.getByText('Step 1 is with the client').waitFor(); only().by = clock() + 2; await look(worker); await worker.waitForTimeout(300); down = true;
  await worker.getByText('Checking with Stellar').waitFor(); assert.equal(await worker.locator('[data-act=settle]').count(), 0);
  Object.assign(only(), { stage: 'disputed', flow: 'stopped', by: clock() + 999 }); down = false; await look(worker); await halt(worker);
});
test('out of touch for a while: the green goes, and the page says when it last knew', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await go(worker); down = true;
  await worker.evaluate(() => { const real = Date.now; Date.now = () => real() + 60_000; }); await worker.locator('#job').getByText('We can’t reach Stellar').waitFor(); assert.match(await worker.locator('#live').textContent(), /We can’t reach Stellar/); assert.match(await worker.title(), /^Unconfirmed: /); assert.equal(await worker.locator('body.go').count(), 0);
});
test('the wrong wallet is caught before anything is sent', async (worker, client, other) => {
  const url = await ask(worker); await start(client, url); const owner = only().client;
  await other.goto(base + url); await other.evaluate((a) => localStorage.setItem('pm:me', JSON.stringify([a])), owner); await other.reload(); const before = planned.size;
  await press(other, 'stop'); await testWallet(other); await other.getByText('This isn’t the wallet that started the job').waitFor(); assert.equal(planned.size, before);
  await press(other, 'stop'); await other.locator('#wallets').waitFor(); // and another can be chosen
});
test('a wallet window that never answers can be cancelled', async (worker, client) => {
  const url = await ask(worker); await client.addInitScript(() => { window.open = () => null; }); await client.goto(base + url);
  await press(client, 'start'); await client.locator('[data-wallet=albedo]').click(); await client.click('#cancel'); await client.getByText('Cancelled. Nothing was sent.').waitFor();
  await press(client, 'start'); await testWallet(client); await client.locator('[data-act=stop]').waitFor();
});
test('one person can play both sides in one browser', async (p) => {
  await ask(p, 'Website', '100', 2); await press(p, 'start'); await testWallet(p); await go(p); await shot(p, 'both'); await deliver(p); await p.getByText('Step 1 is with the client').waitFor();
  await p.click('[data-as=client]'); await sees(p, 'Happy with step 1?'); await press(p, 'approve'); await sees(p, 'Step 2 of 2'); await p.click('[data-as=worker]'); await go(p);
});
test('slow network: says wait, holds the buttons, then updates', async (worker, client) => {
  slow = true; const url = await ask(worker); await client.goto(base + url); await press(client, 'start'); await testWallet(client);
  await client.getByText('Don’t send it again').waitFor(); assert.ok(await client.locator('[data-act=start]').isDisabled()); await client.locator('[data-act=stop]').waitFor(); await client.getByText('Don’t send it again').waitFor({ state: 'hidden' });
});
test('a transaction that never lands: you can try again, but only once it can’t land any more', async (worker, client) => {
  slow = 'never'; const url = await ask(worker); await client.goto(base + url); await press(client, 'start'); await testWallet(client); await client.getByText('Don’t send it again').waitFor();
  skip = 200; await client.waitForTimeout(4500); assert.ok(await client.getByText('Don’t send it again').isVisible()); skip = 400; await client.getByText('It didn’t go through').waitFor(); assert.ok(await client.locator('[data-act=start]').isEnabled());
});
test('already started while the server is still waiting: the buttons work at once', async (worker, client) => {
  const url = await ask(worker); hang = 15_000; await start(client, url); await client.locator('[data-act=stop]:enabled').waitFor({ timeout: 1500 }); assert.equal(await client.locator('#status').textContent(), '');
});
for (const [how, answer] of [['connection lost', (r) => r.abort()], ['server error', (r) => r.fulfill({ status: 500, json: { error: 'internal' } })]]) test(`${how} right after signing: never says nothing was sent`, async (worker, client) => {
  const url = await ask(worker); await client.route('**/api/submit', async (r) => { await r.fetch(); await answer(r); }); slow = true; await client.goto(base + url); await press(client, 'start'); await testWallet(client);
  await client.getByText('Don’t send it again').waitFor(); await client.locator('[data-act=stop]').waitFor();
});
test('a status check that hangs does not stop the page from updating', async (worker, client) => {
  await worker.addInitScript(() => { const real = AbortSignal.timeout; AbortSignal.timeout = (ms) => real.call(AbortSignal, ms / 20); }); const url = await ask(worker);
  let hung = 0; await worker.route('**/api/job/**', (r) => (hung++ ? r.continue() : null)); await start(client, url); await go(worker); assert.ok(hung > 1);
});
test('coming back to the tab again and again does not multiply the status checks', async (worker) => {
  await ask(worker); stall = 300; await worker.evaluate(() => { for (let i = 0; i < 6; i++) document.dispatchEvent(new Event('visibilitychange')); }); await worker.waitForTimeout(1000);
  let n = 0; worker.on('request', (r) => { if (r.url().includes('/api/job/')) n++; }); await worker.waitForTimeout(9000); assert.ok(n >= 1 && n <= 3, `${n} checks in 9 seconds`);
});
test('before signing, says how the wallet will show the amount', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); await press(client, 'start'); await client.locator('#wallets-why').getByText('If it shows 1000000000, that means 100 XLM.').waitFor();
});
test('worker opens the link while Stellar is down: the page recovers by itself', async (worker) => {
  const url = await ask(worker); down = true; await worker.goto(base + url); await worker.getByText('We could not check this job').first().waitFor(); down = false; await worker.getByText('Don’t start work until').waitFor();
});
test('a slow old answer, or a node that is behind, never turns the light green again', async (worker, client) => {
  const url = await ask(worker); await start(client, url); await worker.reload(); await go(worker);
  lag = 2500; await look(worker); await worker.waitForTimeout(400); const old = { ...only() }; Object.assign(only(), { stage: 'disputed', flow: 'stopped', by: clock() + 999 }); await look(worker); await halt(worker);
  let green = false; for (let i = 0; i < 35; i++) { green ||= !!(await worker.locator('body.go').count()); await worker.waitForTimeout(100); }
  behind = true; Object.assign(only(), old); await look(worker); await worker.waitForTimeout(500); green ||= !!(await worker.locator('body.go').count()); assert.equal(green, false);
});
test('sent and still waiting: survives a reload, and nothing on the page can replace the warning', async (worker, client) => {
  slow = 'never'; const url = await ask(worker); await client.goto(base + url); await press(client, 'start'); await testWallet(client); await client.getByText('Don’t send it again').waitFor();
  assert.ok(await client.locator('[data-act=identify]').isDisabled()); await client.reload(); await client.getByText('Don’t send it again').waitFor(); assert.ok(await client.locator('[data-act=start]').isDisabled());
  jobs.set(url.slice(3), rules('start', 'G', { worker: 'W', steps: 3, period: 999, amount: 1n }, null, clock())); await client.getByText('Don’t send it again').waitFor({ state: 'hidden' }); await client.reload(); await client.locator('body.work').waitFor(); assert.equal(await client.locator('#status').textContent(), '');
});
test('not enough money: the next try lets you choose another wallet', async (worker, client) => {
  const url = await ask(worker); poor = true; await client.goto(base + url); await press(client, 'start'); await testWallet(client); await client.getByText('doesn’t have enough').waitFor();
  poor = false; await press(client, 'start'); await client.locator('#wallets').waitFor(); await testWallet(client); await client.locator('[data-act=stop]').waitFor();
});
test('free test XLM: a dropped request is asked again, and a slow one is waited for', async (p) => {
  let asked = 0; unfunded = true; await p.route('https://friendbot.stellar.org/**', (r) => { if (++asked === 1) return r.abort(); setTimeout(() => { unfunded = false; }, 1000); return r.fulfill({ json: {} }); });
  await p.goto(`${base}/app`); await p.fill('#note', 'Job'); await p.fill('#amount', '5'); await p.click('#go'); await testWallet(p); await p.getByText('This can take up to a minute').waitFor();
  await p.waitForURL('**/j/*', { timeout: 40_000 }); assert.equal(asked, 2);
});
test('blocked storage: refuses a test wallet that would be lost', async (p) => {
  await p.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('blocked'); }; }); await p.goto(`${base}/app`); await p.fill('#note', 'Job'); await p.fill('#amount', '5'); await p.click('#go'); await testWallet(p);
  await p.getByText('won’t save a test wallet').waitFor();
});
test('buttons work at once even when Stellar answers slowly', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); stall = 6000; await client.click('[data-act=start]', { timeout: 1500 }); await client.locator('#sure').waitFor({ timeout: 1500 }); stall = 0;
});
test('form: mistakes are explained next to the field, links show their status', async (p) => {
  await p.goto(`${base}/app`); await p.click('#go'); await p.locator('#amount-err').getByText('Enter an amount').waitFor(); assert.equal(await p.evaluate(() => document.activeElement.id), 'amount');
  await p.fill('#amount', '1,5'); await p.click('#go'); await p.getByText('Use a dot for decimals').waitFor(); await p.fill('#amount', '5'); await p.getByText('25 XLM in total').waitFor(); await p.click('#go'); await p.locator('#note-err').getByText('Say what the job is').waitFor(); await shot(p, 'form-error');
  await p.fill('#steps', '51'); await p.click('#go'); await p.locator('#steps-err').getByText('between 1 and 50').waitFor(); await p.fill('#steps', '2');
  await p.fill('#note', 'see evil.com'); await p.click('#go'); await testWallet(p); await p.locator('#note-err').getByText('Links are not allowed').waitFor();
  const url = await ask(p, 'Job'); await p.goto(`${base}/app`); assert.equal(await p.locator('#links a').getAttribute('href'), url); await p.locator('#links').getByText('Not started').waitFor(); await shot(p, 'form');
});
test('keyboard only: visible focus, nothing lost, and no starting by pressing Enter twice', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); const on = () => client.evaluate(() => document.activeElement.dataset.act ?? document.activeElement.id ?? '');
  const button = client.locator('[data-act=start]'); await client.locator('[data-act=start]:enabled').waitFor(); await client.keyboard.press('Tab'); await button.focus();
  assert.equal(await button.evaluate((b) => getComputedStyle(b).outlineColor), 'rgb(20, 33, 61)');
  await client.keyboard.press('Enter'); await client.locator('#sure').waitFor(); assert.equal(await on(), 'sure-t'); await client.keyboard.press('Enter'); assert.ok(await client.locator('#sure').isVisible());
  await client.keyboard.press('Escape'); assert.equal(await on(), 'start');
  await client.keyboard.press('Enter'); await client.click('#sure-yes'); await client.locator('#wallets').waitFor(); await client.keyboard.press('Escape'); await client.waitForTimeout(200); assert.equal(await on(), 'start', 'cancelling the wallet returns to the button');
  await press(client, 'start'); await testWallet(client); await client.locator('[data-act=stop]:enabled').waitFor(); assert.equal(await client.evaluate(() => document.activeElement.tagName), 'H1');
  Object.assign(only(), { stage: 'review', by: clock() + 999 }); await look(client); await sees(client, 'Happy with step 1?'); assert.equal(await client.evaluate(() => document.activeElement.tagName), 'H1', 'still on the heading after the page changes');
});
test('a question about the old state closes when the job changes', async (worker, client, other) => {
  const url = await ask(worker); await other.goto(base + url); await other.click('[data-act=start]'); await other.locator('#sure').waitFor(); await start(client, url);
  await other.locator('body.work').waitFor(); assert.ok(!(await other.locator('#sure').isVisible())); assert.match(await other.locator('#live').textContent(), /^Step 1/);
});
test('text at twice the size still fits a phone', async (p) => {
  await p.setViewportSize({ width: 375, height: 667 }); const url = await ask(p);
  for (const path of ['/', '/app', url]) { await p.goto(base + path); await p.evaluate(() => { document.documentElement.style.fontSize = '200%'; }); const over = await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => !e.closest('.sr,dialog') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.outerHTML.slice(0, 80))); assert.deepEqual(over, [], path); }
});
test('landing page: play the job, stop it, start over', async (p) => {
  await p.goto(base); await shot(p, 'landing'); await p.click('#try-go'); await p.locator('body.go').waitFor(); await p.click('#try-go'); await p.getByText('step 2 funded itself').waitFor(); await shot(p, 'landing-go'); await p.click('#try-stop'); await p.locator('body.halt').waitFor(); await shot(p, 'landing-stop');
  await p.click('#try-reset'); assert.equal(await p.locator('body.go, body.halt').count(), 0); for (let i = 0; i < 11; i++) await p.click('#try-go'); await p.getByText('Five steps, all paid').waitFor();
});
test('no sideways scrolling at 320 px, even with a huge amount and a long job', async (p, client) => {
  await p.setViewportSize({ width: 320, height: 640 }); await client.setViewportSize({ width: 320, height: 640 }); const url = await ask(p, 'W'.repeat(60), '36,893,488,147.0123456', 50);
  for (const path of ['/', '/app', url]) { await p.goto(base + path); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path); }
  await start(client, url); await shot(client, 'huge'); assert.ok(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

const results = [];
for (const [name, fn] of cases.filter(([n], i) => (!process.env.ONLY || n.includes(process.env.ONLY)) && (!process.env.PART || i % 4 === Number(process.env.PART)))) {
  jobs = new Map(); planned = new Map(); broke = down = slow = stall = hang = lag = poor = behind = unfunded = false; skip = 0; ledger = 100; handler = createHandler({ contract: 'C'.repeat(56), chain, origin: base, clock: () => Date.now() + skip * 1000 });
  const size = process.env.PHONE ? { viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : {};
  const people = [await person(size), await person(size), await person(size)];
  try { await fn(...people); assert.deepEqual(people.flatMap((p) => p.problems), []); results.push(true); console.log(`ok    ${name}`); } catch (e) { results.push(false); console.log(`FAIL  ${name}\n${e.message}`); }
  await Promise.all(people.map((p) => p.context().close()));
}
await browser.close(); srv.close(); setTimeout(() => process.exit(results.every(Boolean) ? 0 : 1), 50);
