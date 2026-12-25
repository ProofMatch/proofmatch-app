// Request-path tests for app/handler.js with Horizon, RPC and the prover stubbed out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Keypair } from '@stellar/stellar-sdk';
import { createHandler } from '../app/handler.js';

const ACCT = Keypair.random().publicKey();
const ID = 'ab'.repeat(32);
const BALANCE = '1234.5678901'; // must never appear in a response

async function serve(over = {}) {
  const calls = { prove: 0, write: [], read: [] };
  const chain = {
    attester: Keypair.random().publicKey(), // must be a valid StrKey: the handler encodes it as an Address
    write: async (method, ...args) => { calls.write.push(method); return { txHash: 'cd'.repeat(32), value: Buffer.from(ID, 'hex') }; },
    read: async (method) => { calls.read.push(method); return null; },
    ...over.chain,
  };
  const fetchFn = over.fetchFn || (async () => new Response(JSON.stringify({ balances: [{ asset_type: 'native', balance: BALANCE }] }), { status: 200 }));
  const prover = async () => { calls.prove++; return { proof: { pi_a: ['1', '2'], pi_b: [['1', '2'], ['3', '4']], pi_c: ['5', '6'] } }; };
  const h = createHandler({ contract: 'C' + 'C'.repeat(55), network: 'testnet', horizon: 'http://horizon.invalid', chain, prover, fetchFn, trustProxy: over.trustProxy });
  const srv = createServer(h).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (body, headers = {}) => fetch(base + '/api/prove-from-account', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { base, post, calls, close: () => srv.close() };
}

test('rejects malformed input before touching Horizon', async (t) => {
  const s = await serve({ fetchFn: async () => assert.fail('Horizon must not be called') }); t.after(s.close);
  assert.equal((await (await s.post({ accountId: 'nope', threshold: '1' })).json()).error, 'invalid_account');
  assert.equal((await (await s.post({ accountId: ACCT, threshold: '1.12345678' })).json()).error, 'invalid_threshold');
  assert.equal((await (await s.post({ accountId: ACCT, threshold: '0' })).json()).error, 'invalid_threshold');
  assert.equal((await s.post('{not json')).status, 400);
});

test('unknown account is 404 and nothing is proved', async (t) => {
  const s = await serve({ fetchFn: async () => new Response('', { status: 404 }) }); t.after(s.close);
  const r = await s.post({ accountId: ACCT, threshold: '1' });
  assert.equal(r.status, 404);
  assert.equal(s.calls.prove, 0);
});

test('below threshold: verified false, no proof, no transaction', async (t) => {
  const s = await serve(); t.after(s.close);
  const j = await (await s.post({ accountId: ACCT, threshold: '1234.5678902' })).json();
  assert.deepEqual(j, { verified: false, reason: 'below_threshold' });
  assert.equal(s.calls.prove, 0);
  assert.deepEqual(s.calls.write, []);
});

test('at threshold: proves, stores on-chain, never returns the balance', async (t) => {
  const s = await serve(); t.after(s.close);
  const text = await (await s.post({ accountId: ACCT, threshold: '1234.5678901' })).text();
  const j = JSON.parse(text);
  assert.equal(j.verified, true);
  assert.equal(j.id, ID);
  assert.equal(j.threshold, '12345678901');
  assert.deepEqual(s.calls.write, ['verify_and_store']);
  assert.ok(!text.includes('1234.5678901') && !text.includes(ACCT), 'response leaks balance or account');
});

test('6th prove request from one IP in a minute is rate limited', async (t) => {
  const s = await serve(); t.after(s.close);
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await s.post({ accountId: 'x', threshold: '1' })).status);
  assert.deepEqual(codes, [400, 400, 400, 400, 400, 429]);
});

test('X-Forwarded-For is ignored unless TRUST_PROXY is set', async (t) => {
  const s = await serve(); t.after(s.close);
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await s.post({ accountId: 'x', threshold: '1' }, { 'x-forwarded-for': `10.0.0.${i}` })).status);
  assert.equal(codes.at(-1), 429);
});

test('oversized body is 413', async (t) => {
  const s = await serve(); t.after(s.close);
  assert.equal((await s.post(JSON.stringify({ pad: 'x'.repeat(5000) }))).status, 413);
});

test('infrastructure errors return a bare 500 with no detail', async (t) => {
  const s = await serve({ chain: { read: async () => { throw new Error('rpc exploded at /secret/path'); } } }); t.after(s.close);
  const r = await fetch(`${s.base}/api/proof/${ID}`);
  assert.equal(r.status, 500);
  assert.deepEqual(await r.json(), { error: 'internal' });
});

test('proof read: 404 when absent, strings when present', async (t) => {
  const absent = await serve(); t.after(absent.close);
  assert.equal((await fetch(`${absent.base}/api/proof/${ID}`)).status, 404);
  const present = await serve({ chain: { read: async () => ({ threshold: 10_000_000_000n, asset: 'XLM', attester: 'G' + 'D'.repeat(55), stored_at: 1796658379n }) } });
  t.after(present.close);
  assert.deepEqual(await (await fetch(`${present.base}/api/proof/${ID}`)).json(),
    { id: ID, threshold: '10000000000', asset: 'XLM', attester: 'G' + 'D'.repeat(55), stored_at: '1796658379' });
});

test('share page escapes on-chain strings', async (t) => {
  const s = await serve({ chain: { read: async () => ({ threshold: 10n, asset: '<script>x</script>', attester: '"><img src=x>', stored_at: 0n }) } });
  t.after(s.close);
  const html = await (await fetch(`${s.base}/v/${ID}`)).text();
  assert.ok(!html.includes('<script>x') && !html.includes('<img src=x>'));
  assert.ok(html.includes('&#60;script&#62;'));
});

test('pasted account with whitespace or lower case is normalised, not rejected', async (t) => {
  const seen = [];
  const s = await serve({ fetchFn: async (url) => { seen.push(url); return new Response(JSON.stringify({ balances: [{ asset_type: 'native', balance: BALANCE }] }), { status: 200 }); } }); t.after(s.close);
  for (const accountId of [` ${ACCT}\n`, ACCT.toLowerCase(), ACCT.slice(0, 28) + ' ' + ACCT.slice(28)]) {
    const j = await (await s.post({ accountId, threshold: '1' })).json();
    assert.equal(j.verified, true, JSON.stringify(accountId));
  }
  assert.ok(seen.every((u) => u.endsWith('/accounts/' + ACCT)), 'Horizon gets the canonical id');
});

test('non-string or still-malformed account is rejected after normalising', async (t) => {
  for (const accountId of [123, ['G'], { a: 1 }, null, ACCT + 'A', ACCT.replace('G', 'S'), ACCT.slice(0, 55) + '1']) {
    const s = await serve({ fetchFn: async () => assert.fail('Horizon must not be called') }); t.after(s.close); // fresh limiter per case
    assert.equal((await (await s.post({ accountId, threshold: '1' })).json()).error, 'invalid_account', JSON.stringify(accountId));
  }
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
