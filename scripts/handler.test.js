// Request-path tests for app/handler.js with Horizon, RPC and the prover stubbed out. Signing is real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { createHash } from 'node:crypto';
import { Keypair, Networks, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';
import { createHandler, cleanNote, originFromEnv } from '../app/handler.js';

const SERVER = Keypair.random(), USER = Keypair.random(), STRANGER = Keypair.random();
const ACCT = USER.publicKey();
const ID = 'ab'.repeat(32);
// sha256(a || b || c) of the stub proof, as the contract computes it: G2 is c1 before c0
const PROVED = createHash('sha256').update(Buffer.from([1, 2, 2, 1, 4, 3, 5, 6].map((n) => n.toString(16).padStart(96, '0')).join(''), 'hex')).digest('hex');
const BALANCE = '1234.5678901'; // must never appear in a response
const signer = (kp, weight = 1) => ({ key: kp.publicKey(), weight, type: 'ed25519_public_key' });
const accountJson = (over = {}) => ({ balances: [{ asset_type: 'credit_alphanum4', balance: '9999999' }, { asset_type: 'native', balance: BALANCE }],
  thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 }, signers: [signer(USER)], ...over });
const ok = (over) => async () => new Response(JSON.stringify(accountJson(over)), { status: 200 });
const stored = (over = {}) => ({ threshold: 10_000_000_000n, asset: 'XLM', attester: SERVER.publicKey(), note: 'Dana, deal 42', stored_at: 1796658379n, ...over });

async function serve(over = {}) {
  const calls = { prove: 0, write: [], read: [] };
  const chain = {
    attester: SERVER.publicKey(),
    write: async (method, args, deadline) => { calls.write.push(method); await over.slow; return { txHash: 'cd'.repeat(32), value: Buffer.from(ID, 'hex') }; },
    read: async (method) => { calls.read.push(method); return null; },
    ...over.chain,
  };
  const prover = async () => { calls.prove++; return { proof: { pi_a: ['1', '2'], pi_b: [['1', '2'], ['3', '4']], pi_c: ['5', '6'] } }; };
  const h = createHandler({ contract: 'C' + 'C'.repeat(55), network: 'testnet', horizon: 'http://horizon.invalid', chain, prover, secret: SERVER.secret(),
    origin: over.origin || 'http://localhost:3000', fetchFn: over.fetchFn || ok(), trustProxy: over.trustProxy });
  const srv = createServer(h).listen(0, '127.0.0.1'); // a wildcard bind can share a port with another app, which then gets our requests
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const jar = new Map();
  const post = async (path, body, headers = {}) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); if (v) jar.set(k, v); else jar.delete(k); }
    return r;
  };
  const challenge = async (account = ACCT) => (await (await post('/api/auth/challenge', { account })).json()).xdr;
  const signIn = async (kp = USER, account = ACCT) => post('/api/auth/verify', { xdr: sign(await challenge(account), kp) });
  return { base, post, jar, calls, challenge, signIn, prove: (body) => post('/api/proofs', body), close: () => srv.close() };
}
const sign = (xdr, ...kps) => { const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); tx.sign(...kps); return tx.toXDR(); };

/* ---------- sign-in ---------- */

test('sign-in: a wallet signature opens a session, sign-out ends it', async (t) => {
  const s = await serve(); t.after(s.close);
  const r = await s.signIn();
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { account: ACCT });
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith('pm_session='));
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  const session = async () => (await (await fetch(s.base + '/api/session', { headers: { cookie: [...s.jar].map((x) => x.join('=')).join('; ') } })).json()).account;
  assert.equal(await session(), ACCT);
  await s.post('/api/auth/logout', {});
  assert.equal(await session(), null);
});

test('sign-in: https cookies are Secure and host-locked', async (t) => {
  const s = await serve({ origin: 'https://proofmatch.example' }); t.after(s.close);
  const cookies = (await s.signIn()).headers.getSetCookie();
  assert.ok(cookies.length >= 2 && cookies.every((c) => c.startsWith('__Host-') && c.includes('; Secure')));
});

test('sign-in: the challenge can never be a real payment', async (t) => {
  const s = await serve(); t.after(s.close);
  const tx = TransactionBuilder.fromXDR(await s.challenge(), Networks.TESTNET);
  assert.equal(tx.sequence, '0');
  assert.ok(tx.operations.every((o) => o.type === 'manageData'));
});

test('sign-in: wrong key, no signature, foreign challenge and junk are refused', async (t) => {
  const s = await serve(); t.after(s.close);
  assert.equal((await s.signIn(STRANGER)).status, 401);
  assert.equal((await s.post('/api/auth/verify', { xdr: await s.challenge() })).status, 401);
  await s.challenge();
  const forged = WebAuth.buildChallengeTx(STRANGER, ACCT, 'localhost:3000', 300, Networks.TESTNET, 'localhost:3000');
  assert.equal((await (await s.post('/api/auth/verify', { xdr: sign(forged, USER) })).json()).error, 'challenge_expired');
  assert.equal((await s.post('/api/auth/verify', { xdr: 'AAAA' })).status, 401);
  assert.equal((await s.post('/api/auth/verify', { xdr: 5 })).status, 400);
  assert.equal((await s.post('/api/auth/challenge', { account: 'nope' })).status, 400);
  assert.ok(!s.jar.has('pm_session'));
});

test('sign-in: a signed challenge is useless in another browser, and only works once', async (t) => {
  const s = await serve(); t.after(s.close);
  const xdr = sign(await s.challenge(), USER);
  assert.equal((await s.post('/api/auth/verify', { xdr }, { cookie: '' })).status, 401);
  assert.equal((await s.post('/api/auth/verify', { xdr })).status, 200);
  assert.equal((await s.post('/api/auth/verify', { xdr })).status, 401);
});

test('sign-in: an expired challenge is refused', async (t) => {
  const s = await serve(); t.after(s.close);
  const xdr = sign(await s.challenge(), USER);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 301_000 });
  const r = await s.post('/api/auth/verify', { xdr });
  assert.equal(r.status, 401); assert.equal((await r.json()).error, 'challenge_expired');
});

test('sign-in: multisig accounts need enough weight, and a removed master key is refused', async (t) => {
  const thresholds = { low_threshold: 1, med_threshold: 2, high_threshold: 2 };
  const weak = await serve({ fetchFn: ok({ thresholds, signers: [signer(USER), signer(STRANGER)] }) }); t.after(weak.close);
  assert.equal((await weak.signIn(USER)).status, 401);
  assert.equal((await weak.post('/api/auth/verify', { xdr: sign(await weak.challenge(), USER, STRANGER) })).status, 200);
  const removed = await serve({ fetchFn: ok({ signers: [signer(USER, 0), signer(STRANGER)] }) }); t.after(removed.close);
  assert.equal((await removed.signIn(USER)).status, 401);
  assert.equal((await removed.signIn(STRANGER)).status, 200);
});

test('sessions cannot be forged, edited, or swapped for a challenge cookie', async (t) => {
  const s = await serve(); t.after(s.close);
  await s.signIn();
  const good = s.jar.get('pm_session'), [, exp, mac] = good.split('.');
  await s.challenge();
  for (const bad of [`${STRANGER.publicKey()}.${exp}.${mac}`, `${ACCT}.${Number(exp) + 9999}.${mac}`, `${ACCT}.${exp}.`, 'x', s.jar.get('pm_challenge')]) {
    const r = await s.post('/api/proofs', { threshold: '1' }, { cookie: `pm_session=${bad}` });
    assert.ok([401, 429].includes(r.status), bad);
  }
  assert.equal(s.calls.prove, 0);
});

test('an expired session is refused', async (t) => {
  const s = await serve(); t.after(s.close);
  await s.signIn();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 3600_000 + 1000 });
  assert.equal((await s.prove({ threshold: '1' })).status, 401);
});

/* ---------- proving ---------- */

test('no session: nobody can make a proof from an account they do not control', async (t) => {
  const s = await serve({ fetchFn: async () => assert.fail('Horizon must not be called') }); t.after(s.close);
  const r = await s.prove({ accountId: ACCT, account: ACCT, threshold: '1' });
  assert.equal(r.status, 401);
  assert.deepEqual(await r.json(), { error: 'sign_in_required' });
  assert.equal(s.calls.prove, 0);
});

test('the account always comes from the session, never the request body', async (t) => {
  const seen = [];
  const s = await serve({ fetchFn: async (url) => { seen.push(url); return ok()(); } }); t.after(s.close);
  await s.signIn();
  await s.prove({ accountId: STRANGER.publicKey(), threshold: '1' });
  assert.ok(seen.length && seen.every((u) => u.endsWith('/accounts/' + ACCT)));
});

test('another tab switched wallets: refused, never proved for the wrong one', async (t) => {
  const s = await serve(); t.after(s.close);
  await s.signIn();
  const r = await s.prove({ account: STRANGER.publicKey(), threshold: '1' });
  assert.equal(r.status, 409); assert.equal((await r.json()).error, 'account_changed');
  assert.equal(s.calls.prove, 0);
  assert.equal((await s.prove({ account: ACCT, threshold: '1' })).status, 200);
});

test('rejects malformed input before proving', async (t) => {
  const s = await serve(); t.after(s.close);
  await s.signIn();
  assert.equal((await (await s.prove({ threshold: '1.12345678' })).json()).error, 'invalid_threshold');
  assert.equal((await (await s.prove({ threshold: '0' })).json()).error, 'invalid_threshold');
  assert.equal((await (await s.prove({ threshold: '1', note: 'see evil.com' })).json()).error, 'invalid_note');
  assert.equal((await s.prove('{not json')).status, 400);
  assert.equal((await s.prove('null')).status, 400);
  assert.equal(s.calls.prove, 0);
});

test('unfunded account: can sign in, gets a clear 404 when proving', async (t) => {
  const s = await serve({ fetchFn: async () => new Response('', { status: 404 }) }); t.after(s.close);
  assert.equal((await s.signIn()).status, 200);
  const r = await s.prove({ threshold: '1' });
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'account_not_found');
  assert.equal(s.calls.prove, 0);
});

test('below threshold: verified false, no proof, no transaction', async (t) => {
  const s = await serve(); t.after(s.close);
  await s.signIn();
  assert.deepEqual(await (await s.prove({ threshold: '1234.5678902' })).json(), { verified: false, reason: 'below_threshold' });
  assert.equal(s.calls.prove, 0);
  assert.deepEqual(s.calls.write, []);
});

test('at threshold: proves, stores on-chain, never returns or logs the balance or account', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const s = await serve(); t.after(s.close);
  await s.signIn();
  const text = await (await s.prove({ threshold: '1234.5678901', note: '  Dana,  deal 42 ' })).text();
  const j = JSON.parse(text), logged = JSON.stringify(log.mock.calls.map((c) => c.arguments));
  assert.equal(j.verified, true);
  assert.equal(j.id, PROVED);
  assert.equal(j.threshold, '12345678901');
  assert.equal(j.note, 'Dana, deal 42');
  assert.deepEqual(s.calls.write, ['verify_and_store']);
  for (const out of [text, logged]) assert.ok(!out.includes(BALANCE) && !out.includes(ACCT), 'leaks balance or account');
});

test('one dropped or failed Horizon read is retried, two are an error', async (t) => {
  t.mock.method(console, 'error', () => {});
  let fail = 0;
  const s = await serve({ fetchFn: async () => { if (fail > 0) { if (fail-- % 2) throw new Error('timeout'); return new Response('', { status: 503 }); } return ok()(); } }); t.after(s.close);
  await s.signIn();
  fail = 1; assert.equal((await s.prove({ threshold: '1' })).status, 200);
  fail = 2; assert.equal((await s.prove({ threshold: '2' })).status, 500);
});

test('unconfirmed transaction: the user still gets the link, and is not told it failed', async (t) => {
  t.mock.method(console, 'error', () => {});
  const s = await serve({ chain: { write: async () => { throw Object.assign(new Error('x'), { code: 'UNCONFIRMED', txHash: 'cd'.repeat(32) }); } } }); t.after(s.close);
  await s.signIn();
  const r = await s.prove({ threshold: '5' }), j = await r.json();
  assert.equal(r.status, 202);
  assert.deepEqual([j.pending, j.verified, j.id, j.txHash], [true, undefined, PROVED, 'cd'.repeat(32)]);
});

test('full queue is a 503 busy', async (t) => {
  const s = await serve({ chain: { write: async () => { throw Object.assign(new Error('x'), { code: 'BUSY' }); } } }); t.after(s.close);
  await s.signIn();
  const r = await s.prove({ threshold: '5' });
  assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'busy' });
});

test('a signer removed after sign-in can no longer prove', async (t) => {
  let signers = [signer(USER), signer(STRANGER)];
  const s = await serve({ fetchFn: async () => ok({ signers })() }); t.after(s.close);
  assert.equal((await s.signIn(STRANGER)).status, 200);
  assert.equal((await s.prove({ threshold: '1' })).status, 200);
  signers = [signer(USER)];
  assert.equal((await s.prove({ threshold: '2' })).status, 401);
  assert.equal(s.calls.write.length, 1);
});

test('double-submit makes one proof and one transaction', async (t) => {
  let release; const s = await serve({ slow: new Promise((r) => { release = r; }) }); t.after(s.close);
  await s.signIn();
  const both = [s.prove({ threshold: '5' }), s.prove({ threshold: '5.0' })];
  setTimeout(release, 100);
  const ids = await Promise.all(both.map(async (r) => (await (await r).json()).id));
  assert.deepEqual(ids, [PROVED, PROVED]);
  assert.equal(s.calls.write.length, 1);
});

test('a failed proof is not remembered: retrying works', async (t) => {
  t.mock.method(console, 'error', () => {});
  let n = 0; const s = await serve({ chain: { write: async () => { if (!n++) throw new Error('rpc down'); return { txHash: 'cd'.repeat(32), value: Buffer.from(ID, 'hex') }; } } }); t.after(s.close);
  await s.signIn();
  assert.equal((await s.prove({ threshold: '5' })).status, 500);
  assert.equal((await s.prove({ threshold: '5' })).status, 200);
});

test('notes: plain words only', () => {
  for (const good of ['', 'Dana, deal 42', 'Ñandú & Co. (2026)', '張偉', 'O’Neil #7']) assert.equal(cleanNote(good), good);
  assert.equal(cleanNote(undefined), '');
  for (const bad of ['http://x', 'evil.com', '<b>', 'a\u202eb', 'a\u200bb', 'a@b', 'x'.repeat(61), 5, {}]) assert.equal(cleanNote(bad), null, JSON.stringify(bad));
});

/* ---------- limits and transport ---------- */

test('6th prove request from one IP in a minute is rate limited, and X-Forwarded-For is ignored by default', async (t) => {
  const s = await serve(); t.after(s.close);
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await s.post('/api/proofs', { threshold: '1' }, { 'x-forwarded-for': `10.0.0.${i}` })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
});

test('behind a proxy: rotating invented headers does not beat the limit, and neither does rotating real IPs', async (t) => {
  for (const spoof of [(i) => ({ 'x-forwarded-for': '9.9.9.9', 'cf-connecting-ip': `10.0.0.${i}`, 'x-real-ip': `10.0.0.${i}` }), (i) => ({ 'x-forwarded-for': `10.0.0.${i}` })]) {
    const s = await serve({ trustProxy: true }); t.after(s.close);
    await s.signIn();
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await s.post('/api/proofs', { threshold: String(i + 1) }, spoof(i))).status);
    assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
    assert.equal(s.calls.write.length, 5);
  }
});

test('requests that cost nothing cannot lock others out, but paid ones are capped overall', async (t) => {
  const s = await serve({ trustProxy: true, fetchFn: async (u) => { const key = u.split('/').at(-1); return ok({ signers: [{ key, weight: 1, type: 'ed25519_public_key' }] })(); } }); t.after(s.close);
  const from = (ip, threshold) => s.post('/api/proofs', { threshold }, { 'x-forwarded-for': ip });
  const wallet = async (ip) => { const kp = Keypair.random(), xdr = (await (await s.post('/api/auth/challenge', { account: kp.publicKey() }, { 'x-forwarded-for': ip })).json()).xdr; await s.post('/api/auth/verify', { xdr: sign(xdr, kp) }, { 'x-forwarded-for': ip }); };
  for (let i = 0; i < 7; i++) { await wallet(`10.0.0.${i}`); for (let k = 0; k < 5; k++) await from(`10.0.0.${i}`, '999999'); }
  const codes = [];
  for (let i = 0; i < 7; i++) { await wallet(`10.0.1.${i}`); for (let k = 0; k < 5; k++) codes.push((await from(`10.0.1.${i}`, String(k + 1))).status); }
  assert.deepEqual([codes.filter((c) => c === 200).length, codes.filter((c) => c === 503).length], [30, 5]);
});

test('oversized body is 413 and non-JSON content types are 415', async (t) => {
  const s = await serve(); t.after(s.close);
  assert.equal((await s.prove(JSON.stringify({ pad: 'x'.repeat(9000) }))).status, 413);
  assert.equal((await s.post('/api/auth/logout', '{}', { 'content-type': 'text/plain' })).status, 415);
});

test('infrastructure errors: bare 500 for the API, a readable page for people', async (t) => {
  t.mock.method(console, 'error', () => {});
  const s = await serve({ chain: { read: async () => { throw new Error('rpc exploded at /secret/path'); } } }); t.after(s.close);
  const r = await fetch(`${s.base}/api/proof/${ID}`);
  assert.equal(r.status, 500);
  assert.deepEqual(await r.json(), { error: 'internal' });
  const p = await fetch(`${s.base}/v/${ID}`), html = await p.text();
  assert.equal(p.status, 503);
  assert.ok(html.includes('could not check this proof') && !html.includes('secret'));
});

test('a malformed request target does not crash the server', async (t) => {
  t.mock.method(console, 'error', () => {});
  const s = await serve(); t.after(s.close);
  const code = await new Promise((r, j) => request({ port: new URL(s.base).port, host: '127.0.0.1', path: '//' }, (res) => { res.resume(); r(res.statusCode); }).on('error', j).end());
  assert.ok(code >= 400 && code < 500);
  assert.equal((await fetch(s.base + '/')).status, 200);
});

test('security headers are on every kind of response', async (t) => {
  const s = await serve(); t.after(s.close);
  for (const p of ['/', '/app', '/v/' + ID, '/api/session', '/nope']) {
    const h = (await fetch(s.base + p)).headers;
    assert.match(h.get('content-security-policy'), /script-src 'self';/, p);
    assert.match(h.get('content-security-policy'), /frame-ancestors 'none'/, p);
    assert.equal(h.get('x-content-type-options'), 'nosniff', p);
    assert.equal(h.get('referrer-policy'), 'no-referrer', p);
  }
});

test('health reports when the fee account needs a refill, without calling the site down', async (t) => {
  const at = async (balance) => { const s = await serve({ chain: { read: async () => SERVER.publicKey() }, fetchFn: ok({ balances: [{ asset_type: 'native', balance }] }) }); t.after(s.close); const r = await fetch(s.base + '/api/health'); return [r.status, (await r.json()).fees]; };
  assert.deepEqual(await at('50.0000000'), [200, 'ok']);
  assert.deepEqual(await at('49.9999999'), [200, 'low']);
});

test('health is 503 when the contract is pinned to a different attester', async (t) => {
  t.mock.method(console, 'error', () => {});
  const good = await serve({ chain: { read: async () => SERVER.publicKey() } }); t.after(good.close);
  assert.equal((await fetch(good.base + '/api/health')).status, 200);
  const bad = await serve({ chain: { read: async () => STRANGER.publicKey() } }); t.after(bad.close);
  assert.equal((await fetch(bad.base + '/api/health')).status, 503);
});

/* ---------- share links ---------- */

test('a proof from any other attester is never shown as verified', async (t) => {
  for (const chain of [{ read: async () => stored({ attester: STRANGER.publicKey() }) }, { readLegacy: async () => stored({ attester: STRANGER.publicKey() }) }]) {
    const s = await serve({ chain }); t.after(s.close);
    assert.equal((await fetch(`${s.base}/api/proof/${ID}`)).status, 404);
    const r = await fetch(`${s.base}/v/${ID}`), html = await r.text();
    assert.equal(r.status, 404);
    assert.ok(!/verified on-chain|held at least/i.test(html));
  }
});

test('proof read: 404 when absent, strings when present', async (t) => {
  const absent = await serve(); t.after(absent.close);
  assert.equal((await fetch(`${absent.base}/api/proof/${ID}`)).status, 404);
  const s = await serve({ chain: { read: async () => stored() } }); t.after(s.close);
  assert.deepEqual(await (await fetch(`${s.base}/api/proof/${ID}`)).json(),
    { id: ID, threshold: '10000000000', asset: 'XLM', note: 'Dana, deal 42', attester: SERVER.publicKey(), stored_at: '1796658379', wallet_verified: true });
});

test('older links still open, and say wallet control was not checked', async (t) => {
  const s = await serve({ chain: { readLegacy: async () => stored({ note: undefined }) } }); t.after(s.close);
  const html = await (await fetch(`${s.base}/v/${ID}`)).text();
  assert.match(html, /Held at least 1,000 XLM/);
  assert.match(html, /Not checked\. This proof was made before wallet sign-in/);
});

test('share page: shows the note, warns when there is none, hides the exact minute', async (t) => {
  const named = await serve({ chain: { read: async () => stored() } }); t.after(named.close);
  const a = await (await fetch(`${named.base}/v/${ID}`)).text();
  assert.match(a, /“Dana, deal 42”/);
  assert.ok(a.includes(new Date(1796658379000).toISOString().slice(11, 13) + ':00 UTC') && !a.includes(new Date(1796658379000).toISOString().slice(11, 16)));
  const anon = await serve({ chain: { read: async () => stored({ note: '' }) } }); t.after(anon.close);
  assert.match(await (await fetch(`${anon.base}/v/${ID}`)).text(), /Nobody named/);
});

test('share page escapes on-chain strings', async (t) => {
  const s = await serve({ chain: { read: async () => stored({ asset: '<script>x</script>', note: '"><img src=x>' }) } }); t.after(s.close);
  const html = await (await fetch(`${s.base}/v/${ID}`)).text();
  assert.ok(!html.includes('<script>x') && !html.includes('<img src=x>'));
  assert.ok(html.includes('&#60;script&#62;'));
});

test('origin: explicit, then preview, then production, then localhost', () => {
  assert.equal(originFromEnv({ PUBLIC_ORIGIN: 'https://a.example/x' }), 'https://a.example');
  assert.equal(originFromEnv({ VERCEL_ENV: 'preview', VERCEL_URL: 'p.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'x.app' }), 'https://p.vercel.app');
  assert.equal(originFromEnv({ VERCEL_ENV: 'production', VERCEL_URL: 'p.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'x.app' }), 'https://x.app');
  assert.equal(originFromEnv({ PORT: '4000' }), 'http://localhost:4000');
});

test('installable on phones: manifest, icons and head tags are served', async (t) => {
  const s = await serve(); t.after(s.close);
  const m = await fetch(s.base + '/manifest.webmanifest');
  assert.equal(m.headers.get('content-type'), 'application/manifest+json');
  const man = await m.json();
  assert.equal(man.display, 'standalone');
  assert.equal(man.start_url, '/');
  for (const i of [...man.icons.map((x) => x.src), '/apple-touch-icon.png']) {
    const r = await fetch(s.base + i);
    assert.equal(r.status, 200, i);
    assert.equal(r.headers.get('content-type'), 'image/png', i);
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer()).slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${i} is a PNG`);
  }
  for (const page of ['/', '/v/' + ID]) {
    const html = await (await fetch(s.base + page)).text();
    assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest">/, page);
    assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon.png">/, page);
    assert.match(html, /<meta name="theme-color"/, page);
  }
});

test('static allow-list does not serve other files or traverse paths', async (t) => {
  const s = await serve(); t.after(s.close);
  for (const p of ['/index.html', '/handler.js', '/../handler.js', '/%2e%2e/handler.js', '/manifest.webmanifest/x', '/icon-999.png', '/.env.local']) {
    const r = await fetch(s.base + p);
    assert.equal(r.status, 404, p);
  }
  assert.equal((await fetch(s.base + '/icon-192.png', { method: 'POST' })).status, 404);
});
