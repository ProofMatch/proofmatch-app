// The real page in a real browser, with Stellar and the prover stubbed: covers what unit tests cannot see.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Keypair } from '@stellar/stellar-sdk';
import { createHandler } from '../app/handler.js';

const SERVER = Keypair.random();
let landed = false, mode = 'ok', gate = null, down = false;
const chain = {
  attester: SERVER.publicKey(),
  write: async () => { await gate; if (mode === 'pending') throw Object.assign(new Error('x'), { code: 'UNCONFIRMED', txHash: 'cd'.repeat(32) }); return { txHash: 'cd'.repeat(32) }; },
  read: async (m) => { if (down) throw new Error('rpc down'); return (m === 'get' && landed ? { threshold: 7_000_000_000n, asset: 'XLM', attester: SERVER.publicKey(), note: '', stored_at: 1796658379n } : null); },
};
const account = (key) => ({ balances: [{ asset_type: 'native', balance: '1000.0000000' }], thresholds: { med_threshold: 0 }, signers: [{ key, weight: 1, type: 'ed25519_public_key' }] });
let n = 0; const prover = async () => ({ proof: { pi_a: [++n, 2], pi_b: [[1, 2], [3, 4]], pi_c: [5, 6] } });
const srv = createServer((q, r) => handler(q, r)).listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
const base = `http://localhost:${srv.address().port}`.replace('localhost', '127.0.0.1');
let handler;
const fresh = () => createHandler({ contract: 'C'.repeat(56), network: 'testnet', horizon: 'http://horizon.invalid', chain, prover, secret: SERVER.secret(), origin: base,
  fetchFn: async (u) => new Response(JSON.stringify(account(u.split('/').at(-1)))) });

const browser = await chromium.launch(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {});
async function open(context) {
  const page = await context.newPage();
  await page.goto(`${base}/app`);
  return page;
}
const newContext = async () => {
  const c = await browser.newContext(); c.setDefaultTimeout(10_000);
  await c.route('http://horizon.invalid/**', (r) => r.fulfill({ json: account(r.request().url().split('/').at(-1)), headers: { 'access-control-allow-origin': '*' } }));
  return c;
};
const signIn = async (page) => { await page.locator('[data-wallet=test]').click(); await page.locator('#make').waitFor(); return page.locator('#account').getAttribute('title'); };
const list = (page, who) => page.evaluate((w) => JSON.parse(localStorage.getItem(`pm:proofs:${w}`) || '[]'), who);
const results = [];
const test = async (name, fn) => {
  landed = false; mode = 'ok'; gate = null; down = false; handler = fresh(); /* new rate limits: one test must not use up another's */ const c = await newContext();
  try { await fn(c); results.push(true); console.log(`ok    ${name}`); } catch (e) { results.push(false); console.log(`FAIL  ${name}\n${e.message}`); }
  await c.close();
};

await test('another tab switches wallets: this tab refuses, then shows the new wallet', async (c) => {
  const one = await open(c), a = await signIn(one);
  const two = await open(c); await two.locator('#make').waitFor();
  await two.click('#signout'); await two.evaluate(() => localStorage.removeItem('pm:test-wallet'));
  const b = await signIn(two); assert.notEqual(a, b);
  await one.fill('#amount', '700'); await one.click('#go');
  await one.getByText('different wallet in another tab').waitFor();
  assert.equal(await one.locator('#account').getAttribute('title'), b);
  assert.deepEqual([await list(one, a), await list(one, b)], [[], []]);
});
await test('signing out while a proof is being made still files it under the right wallet', async (c) => {
  let release; gate = new Promise((r) => { release = r; });
  const page = await open(c), who = await signIn(page);
  await page.fill('#amount', '700'); const reply = page.waitForResponse('**/api/proofs'); await page.click('#go');
  await page.click('#signout'); await page.locator('#signin').waitFor(); release(); await reply; await page.waitForTimeout(200);
  assert.equal((await list(page, who)).length, 1);
  assert.equal((await list(page, 'null')).length, 0);
  assert.ok(await page.locator('#signin').isVisible());
});
await test('a pending proof survives a reload, gives no dead link, and becomes a link once it lands', async (c) => {
  mode = 'pending';
  const page = await open(c); await signIn(page);
  await page.fill('#amount', '700'); await page.click('#go');
  await page.getByText('Still waiting for confirmation').waitFor();
  await page.reload(); await page.getByText('Waiting for Stellar').waitFor();
  assert.equal(await page.locator('#proofs a').count(), 0);
  landed = true; await page.reload(); await page.locator('#proofs a').waitFor();
});
await test('a pending proof that never lands says so', async (c) => {
  mode = 'pending';
  const page = await open(c), who = await signIn(page);
  await page.fill('#amount', '700'); await page.click('#go'); await page.getByText('Still waiting for confirmation').waitFor();
  await page.evaluate((w) => { const k = `pm:proofs:${w}`, h = JSON.parse(localStorage.getItem(k)); h[0].at -= 6 * 60_000; localStorage.setItem(k, JSON.stringify(h)); }, who);
  await page.reload(); await page.getByText('Not confirmed. Make a new proof.').waitFor();
});
await test('an expired session, then signing in again: the form is ready, not spinning', async (c) => {
  const page = await open(c); await signIn(page);
  await c.clearCookies(); await page.fill('#amount', '700'); await page.click('#go');
  await page.getByText('Your sign-in expired').waitFor(); await signIn(page);
  assert.equal(await page.locator('#make-status').textContent(), '');
  assert.ok(await page.locator('#go').isEnabled());
});
await test('signing out mid-proof frees the form, and the old proof cannot disturb the new one', async (c) => {
  let release; gate = new Promise((r) => { release = r; });
  const page = await open(c); await signIn(page);
  await page.fill('#amount', '700'); const first = page.waitForResponse('**/api/proofs'); await page.click('#go');
  await page.click('#signout'); await page.locator('#signin').waitFor(); await signIn(page);
  assert.equal(await page.locator('#make-status').textContent(), ''); assert.ok(await page.locator('#go').isEnabled());
  let release2; gate = new Promise((r) => { release2 = r; });
  await page.fill('#amount', '600'); await page.click('#go'); release(); await first;
  await page.locator('#proofs li').waitFor(); // same wallet: the first proof still reaches its list
  assert.ok(await page.locator('#go').isDisabled()); assert.ok(await page.locator('#done').isHidden());
  release2(); await page.getByText('Held at least 600 XLM').waitFor();
});
await test('a check that fails is not a no: never tells the holder to pay again', async (c) => {
  mode = 'pending';
  const page = await open(c), who = await signIn(page);
  await page.fill('#amount', '700'); await page.click('#go'); await page.getByText('Still waiting for confirmation').waitFor();
  await page.evaluate((w) => { const k = `pm:proofs:${w}`, h = JSON.parse(localStorage.getItem(k)); h[0].at -= 6 * 60_000; localStorage.setItem(k, JSON.stringify(h)); }, who);
  down = true; await page.reload(); await page.getByText('Could not check').waitFor();
  assert.equal(await page.getByText('Make a new proof').count(), 0);
});
await browser.close(); srv.close();
setTimeout(() => process.exit(results.every(Boolean) ? 0 : 1), 50);
