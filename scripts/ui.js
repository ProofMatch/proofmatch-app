// The real pages in a real browser, with an in-memory contract instead of Stellar. Signing is real.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Account, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createHandler } from '../app/handler.js';
import { encode } from '../app/terms.js';

let deals, planned, late, down, slow, stall;
const coded = (code) => Object.assign(new Error(code), { code });
const chain = {
  token: async () => 'C', exists: async () => true,
  get: async (t) => { if (stall) await new Promise((r) => setTimeout(r, stall)); if (down) throw new Error('down'); return deals.get(encode(t)) ?? null; },
  async prepare(action, who, terms) {
    const id = encode(terms), d = deals.get(id);
    if (action === 'lock' && d) throw coded('already_locked');
    const tx = new TransactionBuilder(new Account(who, '1'), { fee: '100', networkPassphrase: Networks.TESTNET }).addOperation(Operation.bumpSequence({ bumpTo: String(planned.size + 2) })).setTimeout(300).build();
    planned.set(Buffer.from(tx.hash()).toString('hex'), { action, who, id, terms });
    return tx.toXDR();
  },
  async submit(x) {
    const tx = TransactionBuilder.fromXDR(x, Networks.TESTNET), hash = Buffer.from(tx.hash()).toString('hex'), { action, who, id, terms } = planned.get(hash), d = deals.get(id);
    assert.equal(tx.signatures.length, 1);
    const run = () => { if (action === 'lock') deals.set(id, { client: who, due: Math.floor(Date.now() / 1000) + (late ? -1 : terms.period), status: 'locked' }); else d.status = { release: 'paid', collect: 'paid', object: 'objected', give_back: 'returned' }[action]; };
    if (action === 'cheat') return { result: 'refused', hash };
    if (['release', 'object'].includes(action) && who !== d.client) return { result: 'refused', hash };
    if (slow) { setTimeout(run, 500); return { result: 'pending', hash }; }
    run(); return { result: 'done', hash };
  },
};
let handler; const srv = createServer((q, r) => handler(q, r)).listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await chromium.launch(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {});
const person = async (opts = {}) => {
  const c = await browser.newContext(opts); c.setDefaultTimeout(10_000); const p = await c.newPage();
  p.problems = []; p.on('pageerror', (e) => p.problems.push(e.message)); p.on('dialog', (d) => d.accept());
  return p;
};
const testWallet = (p) => p.locator('[data-wallet=test]').click();
async function ask(p, note = 'Logo design', amount = '500') {
  await p.goto(`${base}/app`); await p.fill('#note', note); await p.fill('#amount', amount); await p.click('#go'); await testWallet(p);
  await p.locator('#done').waitFor(); return p.locator('#done-link').getAttribute('href');
}
const lock = async (p, url) => { await p.goto(base + url); await p.click('[data-act=lock]'); await testWallet(p); await p.locator('body.locked, body.ready').waitFor(); };
const cases = [], test = (name, fn) => cases.push([name, fn]);

test('worker asks, client locks, the worker’s open page turns green by itself', async (worker, client) => {
  const url = await ask(worker); await worker.click('#open'); await worker.getByText('Not locked yet').waitFor();
  assert.ok(await worker.getByText('This is your wallet').isVisible());
  await lock(client, url);
  await worker.getByRole('heading', { name: '500 XLM is locked for you' }).waitFor();
  assert.equal(await worker.locator('[data-act=release]').count(), 0, 'the worker is not offered the client’s buttons');
  await client.click('[data-act=release]'); await client.locator('body.paid').waitFor();
});
test('cheating shows the refusal, and the money stays', async (worker, client) => {
  const url = await ask(worker); await lock(client, url);
  await client.click('[data-act=cheat]'); await client.getByRole('heading', { name: 'The money didn’t move' }).waitFor();
  assert.match(await client.locator('#refused-tx').getAttribute('href'), /\/tx\/[0-9a-f]{64}$/); assert.ok(await client.locator('body.locked').count());
});
test('object, then the worker gives it back', async (worker, client) => {
  const url = await ask(worker); await lock(client, url);
  await client.click('[data-act=object]'); await client.getByRole('heading', { name: 'is frozen' }).waitFor(); assert.equal(await client.locator('[data-act=object]').count(), 0);
  await worker.goto(base + url); await worker.click('[data-act=give_back]'); await testWallet(worker); await worker.locator('body.returned').waitFor();
});
test('deadline passed: a stranger can trigger the payment', async (worker, client, stranger) => {
  late = true; const url = await ask(worker); await lock(client, url);
  await stranger.goto(base + url); await stranger.click('[data-act=collect]'); await testWallet(stranger); await stranger.locator('body.paid').waitFor();
});
test('one person can play both sides in one browser', async (p) => {
  const url = await ask(p); await p.goto(base + url);
  assert.equal(await p.locator('[data-act=lock]').count(), 1, 'a solo tester must be able to lock');
  await p.evaluate(() => localStorage.removeItem('pm:test')); await p.reload(); await p.getByText('This is your wallet').waitFor();
  assert.equal(await p.locator('[data-act=lock]').count(), 0, 'a worker with a real wallet is not'); await p.evaluate((w) => localStorage.setItem('pm:test', w), await p.locator('#deal').getAttribute('data-worker')); await p.reload(); await p.locator('[data-act=lock]').waitFor();
  await p.click('[data-act=lock]'); await testWallet(p); await p.locator('body.locked').waitFor(); await p.click('[data-act=release]'); await p.locator('body.paid').waitFor();
});
test('slow network: says wait, blocks nothing else, then updates', async (worker, client) => {
  slow = true; const url = await ask(worker); await client.goto(base + url); await client.click('[data-act=lock]'); await testWallet(client);
  await client.getByText('Don’t send it again').waitFor(); await client.locator('body.locked').waitFor();
  await client.getByText('Don’t send it again').waitFor({ state: 'hidden' });
});
test('network down while watching: keeps the last known state', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); await client.getByText('Not locked yet').waitFor(); down = true; await client.waitForTimeout(4500);
  assert.ok(await client.getByText('Not locked yet').isVisible()); assert.equal((await client.reload()).status(), 503);
});
test('ask form: mistakes are explained, links are listed, nothing scrolls sideways on a phone', async (_, __, p) => {
  await p.setViewportSize({ width: 360, height: 740 });
  await p.goto(`${base}/app`); await p.click('#go'); await p.getByText('Say what the job is').waitFor();
  await p.fill('#note', 'Job'); await p.fill('#amount', '1,5'); await p.click('#go'); await p.getByText('Use a dot for decimals').waitFor();
  const url = await ask(p, 'Job'); await p.reload(); assert.equal(await p.locator('#links a').getAttribute('href'), url);
  for (const path of ['/', '/app', url]) { await p.goto(base + path); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path); }
});

test('buttons work at once even when Stellar answers slowly', async (worker, client) => {
  const url = await ask(worker); await client.goto(base + url); stall = 6000;
  await client.click('[data-act=lock]', { timeout: 1500 }); await client.locator('#wallets').waitFor({ timeout: 1500 }); stall = 0;
});
test('the deadline passes on screen even when Stellar does not answer', async (worker, client) => {
  const url = await ask(worker); await lock(client, url); for (const d of deals.values()) d.due = Math.floor(Date.now() / 1000) + 2;
  await client.reload(); await client.locator('body.locked').waitFor(); down = true;
  await client.locator('[data-act=collect]').waitFor({ timeout: 4000 });
});

const results = [];
for (const [name, fn] of cases) {
  deals = new Map(); planned = new Map(); late = down = slow = stall = false; handler = createHandler({ contract: 'C'.repeat(56), chain, origin: base });
  const people = [await person(), await person(), await person()];
  try { await fn(...people); assert.deepEqual(people.flatMap((p) => p.problems), []); results.push(true); console.log(`ok    ${name}`); } catch (e) { results.push(false); console.log(`FAIL  ${name}\n${e.message}`); }
  await Promise.all(people.map((p) => p.context().close()));
}
await browser.close(); srv.close(); setTimeout(() => process.exit(results.every(Boolean) ? 0 : 1), 50);
