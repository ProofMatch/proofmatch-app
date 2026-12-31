// Request paths of app/handler.js with the chain stubbed out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { Keypair } from '@stellar/stellar-sdk';
import { createHandler, handlerFromEnv, originFromEnv } from '../app/handler.js';
import { decode, encode } from '../app/terms.js';
import { phase } from '../app/view.js';

const W = Keypair.random().publicKey(), CLIENT = Keypair.random().publicKey(), NOW = 1_800_000_000;
const CODE = encode({ worker: W, amount: 5_000_000_000n, period: 604_800, note: 'Logo design' });
const LOCKED = { client: CLIENT, due: NOW + 1000, status: 'locked' };
const coded = (code) => Object.assign(new Error(`secret detail ${code}`), { code });

async function serve(t, over = {}, opts = {}) {
  const calls = [];
  const chain = { token: async () => 'C…', exists: async () => true, get: async () => null, prepare: async (...a) => { calls.push(a); return 'XDR'; }, submit: async (x) => { calls.push(x); return { result: 'done', hash: 'ab' }; }, ...over };
  const srv = createServer(createHandler({ contract: 'C'.repeat(56), chain, origin: 'http://localhost:3000', clock: () => NOW * 1000, ...opts })).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r)); t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const html = async (deal, code = CODE) => { over.get = async () => deal; chain.get = over.get; const r = await fetch(`${base}/p/${code}`); return [r.status, await r.text()]; };
  return { base, post, html, calls };
}
const quiet = (t) => t.mock.method(console, 'error', () => {});

test('link: carries exactly what was asked', async (t) => {
  const s = await serve(t);
  const { url } = await (await s.post('/api/link', { worker: W, amount: '1,500.5', period: 120, note: ' Logo  design ' })).json();
  const { salt, ...got } = decode(url.slice(3));
  assert.deepEqual(got, { worker: W, amount: 15_005_000_000n, period: 120, note: 'Logo design' });
});

test('link: bad input is refused with a reason', async (t) => {
  const s = await serve(t), good = { worker: W, amount: '5', period: 120, note: 'Job' };
  for (const [over, error] of [[{ worker: 'GABC' }, 'invalid_account'], [{ worker: null }, 'invalid_account'], [{ amount: '0' }, 'invalid_amount'], [{ amount: '1,5' }, 'invalid_amount'], [{ amount: 5 }, 'invalid_amount'], [{ note: '' }, 'invalid_note'], [{ note: 'see evil.com' }, 'invalid_note'], [{ period: 59 }, 'invalid_period'], [{ period: 2_592_001 }, 'invalid_period'], [{ period: '120' }, 'invalid_period']]) {
    const r = await s.post('/api/link', { ...good, ...over }); assert.deepEqual([r.status, (await r.json()).error], [400, error]);
  }
  const gone = await serve(t, { exists: async () => false });
  assert.equal((await (await gone.post('/api/link', good)).json()).error, 'account_missing');
});

test('page: each state says what it is, and the server never paints it green', async (t) => {
  const s = await serve(t), see = async (deal, text) => { const [code, html] = await s.html(deal); assert.equal(code, 200); assert.ok(html.includes(text), text); assert.ok(!/<body class="[^"]*yours/.test(html)); return html; };
  const waiting = await see(null, 'Only lock it if you know who sent this'); assert.ok(waiting.includes('Not locked yet') && !waiting.includes('bolt shut'));
  assert.ok((await see(LOCKED, 'Are you the worker? Don’t start yet.')).includes('bolt shut'));
  await see({ ...LOCKED, due: NOW - 20 }, 'Ready to collect'); await see({ ...LOCKED, due: NOW }, 'Deadline passed');
  assert.ok(!(await see({ ...LOCKED, status: 'objected', due: NOW - 5 }, 'is frozen')).includes('data-act="collect"'));
  await see({ ...LOCKED, status: 'paid' }, 'paid to the worker'); await see({ ...LOCKED, status: 'returned' }, 'went back to the client');
});

test('page: names both wallets in full', async (t) => {
  const [, html] = await (await serve(t)).html(LOCKED); assert.ok(html.includes(W) && html.includes(CLIENT));
});

test('view: after the deadline, "ready" needs an answer from after the deadline', () => {
  assert.equal(phase(LOCKED, LOCKED.due, LOCKED.due - 1), 'checking'); assert.equal(phase(LOCKED, LOCKED.due + 14, LOCKED.due + 14), 'checking', 'a last-second freeze may not show yet'); assert.equal(phase(LOCKED, LOCKED.due + 15, LOCKED.due + 15), 'ready'); assert.equal(phase({ ...LOCKED, status: 'objected' }, LOCKED.due + 9, 0), 'objected');
});

test('an answer is as old as its question, however long Stellar took', async (t) => {
  let time = NOW; const s = await serve(t, { get: async () => { time += 9; return LOCKED; } }, { clock: () => time * 1000 });
  assert.equal((await (await fetch(`${s.base}/api/deal/${CODE}`)).json()).now, NOW);
});
test('health: a crowd asking at once is one question to Stellar', async (t) => {
  let n = 0; const s = await serve(t, { token: async () => { n++; await new Promise((r) => setTimeout(r, 100)); return 'C'; } });
  const all = await Promise.all(Array.from({ length: 40 }, () => fetch(`${s.base}/api/health`))); assert.ok(all.every((r) => r.status === 200)); assert.equal(n, 1);
});

test('page: an altered link never looks like a payment', async (t) => {
  const s = await serve(t, { get: async () => LOCKED });
  for (const bad of [CODE.slice(0, 40), 'A'.repeat(84), CODE.slice(0, -1) + '!']) {
    const r = await fetch(`${s.base}/p/${bad}`); assert.equal(r.status, 404); assert.ok(!/bolt shut/.test(await r.text()));
  }
});

test('page: when Stellar is down it says so, and never guesses', async (t) => {
  quiet(t); const s = await serve(t, { get: async () => { throw new Error('rpc at /secret'); } });
  const r = await fetch(`${s.base}/p/${CODE}`), html = await r.text();
  assert.equal(r.status, 503); assert.ok(html.includes('Do not start work') && !html.includes('secret')); assert.equal(r.headers.get('refresh'), '10'); assert.ok(html.includes('Try again now'));
  const j = await fetch(`${s.base}/api/deal/${CODE}`); assert.equal(j.status, 500); assert.deepEqual(await j.json(), { error: 'internal' });
});

test('tx: passes the action on, refuses anything unknown', async (t) => {
  const s = await serve(t);
  assert.deepEqual(await (await s.post('/api/tx', { action: 'lock', account: CLIENT, code: CODE })).json(), { xdr: 'XDR' });
  assert.deepEqual([s.calls[0][0], s.calls[0][1], s.calls[0][2].worker], ['lock', CLIENT, W]);
  for (const bad of [{ action: 'constructor' }, { action: 'steal' }, { account: 'x' }, { code: 'x' }, { code: null }]) assert.equal((await s.post('/api/tx', { action: 'lock', account: CLIENT, code: CODE, ...bad })).status, 400);
  assert.equal(s.calls.length, 1);
});

test('tx: the cheat button can never return the money for real', async (t) => {
  const s = await serve(t);
  assert.equal((await (await s.post('/api/tx', { action: 'cheat', account: W, code: CODE })).json()).error, 'worker_can');
  assert.equal(s.calls.length, 0);
});

test('reasons reach the person, details stay in the log', async (t) => {
  quiet(t);
  for (const [code, status] of [['not_enough', 409], ['account_missing', 409], ['busy', 503]]) {
    const r = await (await serve(t, { prepare: async () => { throw coded(code); } })).post('/api/tx', { action: 'lock', account: CLIENT, code: CODE });
    assert.equal(r.status, status); assert.deepEqual(await r.json(), { error: code });
  }
  const r = await (await serve(t, { submit: async () => { throw new Error('secret'); } })).post('/api/submit', { xdr: 'x' });
  assert.equal(r.status, 500); assert.deepEqual(await r.json(), { error: 'internal' });
});

test('limits: per IP, and only the proxy’s own header is believed', async (t) => {
  const many = async (s, headers) => { const codes = []; for (let i = 0; i < 32; i++) codes.push((await s.post('/api/submit', { xdr: 'x' }, headers(i))).status); return codes.filter((c) => c === 429).length; };
  assert.equal(await many(await serve(t), (i) => ({ 'x-forwarded-for': `10.0.0.${i}` })), 2);
  assert.equal(await many(await serve(t, {}, { trustProxy: true }), (i) => ({ 'x-forwarded-for': '9.9.9.9', 'x-real-ip': `10.0.0.${i}` })), 2);
  assert.equal(await many(await serve(t, {}, { trustProxy: true }), (i) => ({ 'x-forwarded-for': `10.0.0.${i}` })), 0);
});

test('oversized, non-JSON and malformed requests', async (t) => {
  const s = await serve(t);
  assert.equal((await s.post('/api/tx', JSON.stringify({ pad: 'x'.repeat(40_000) }))).status, 413);
  assert.equal((await s.post('/api/tx', '{}', { 'content-type': 'text/plain' })).status, 415);
  for (const bad of ['{', 'null', '5']) assert.equal((await s.post('/api/tx', bad)).status, 400);
  const code = await new Promise((r, j) => request({ port: new URL(s.base).port, host: '127.0.0.1', path: '//' }, (res) => { res.resume(); r(res.statusCode); }).on('error', j).end());
  assert.ok(code >= 400 && code < 500);
});

test('security headers everywhere; pages and icons are served, other files are not', async (t) => {
  const s = await serve(t);
  for (const p of ['/', '/app', `/p/${CODE}`, `/api/deal/${CODE}`, '/nope']) {
    const h = (await fetch(s.base + p)).headers;
    assert.match(h.get('content-security-policy'), /script-src 'self';.*frame-ancestors 'none'/, p); assert.equal(h.get('referrer-policy'), 'no-referrer', p);
  }
  for (const p of ['/deal.js', '/app.js', '/home.js', '/testwallet.js', '/site.css', '/og.png', '/icon-192.png', '/manifest.webmanifest']) assert.equal((await fetch(s.base + p)).status, 200, p);
  for (const p of ['/index.html', '/../handler.js', '/%2e%2e/handler.js', '/.env.local']) assert.equal((await fetch(s.base + p)).status, 404, p);
  assert.ok((await (await fetch(s.base + '/app')).text()).includes('data-wallet="varial"'));
});

test('old balance-proof links say they are retired', async (t) => {
  const r = await fetch(`${(await serve(t)).base}/v/${'ab'.repeat(32)}`); assert.equal(r.status, 410); assert.match(await r.text(), /retired/);
});

test('health follows the contract', async (t) => {
  quiet(t);
  assert.equal((await fetch(`${(await serve(t)).base}/api/health`)).status, 200);
  assert.equal((await fetch(`${(await serve(t, { token: async () => { throw new Error('x'); } })).base}/api/health`)).status, 503);
});

test('refuses to start on mainnet', () => {
  assert.throws(() => handlerFromEnv({ PROOFMATCH_NETWORK: 'mainnet', PROOFMATCH_CONTRACT: 'C' }), /testnet only/);
  assert.throws(() => handlerFromEnv({}), /contract id/);
  assert.equal(originFromEnv({ VERCEL_ENV: 'preview', VERCEL_URL: 'p.vercel.app' }), 'https://p.vercel.app');
});
