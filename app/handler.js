// ProofMatch request handler: Horizon balance -> Groth16 proof -> on-chain verify+anchor -> /v/:id
import { readFileSync } from 'node:fs';
import { prove, proofArg, toStroops } from './zk.js';
import { makeChain, addr, bytes, proofScVal, sym, u64 } from './chain.js';

const ACCOUNT = /^G[A-Z2-7]{55}$/;
const ID = /^[0-9a-f]{64}$/;
const INDEX = readFileSync(new URL('public/index.html', import.meta.url));
// Fixed allow-list of static files (no path joins, so no traversal). Icons + manifest make the site installable on phones.
const asset = (f, type, cache) => ({ body: readFileSync(new URL('public/' + f, import.meta.url)), headers: { 'content-type': type, 'cache-control': cache } });
const DAY = 'public, max-age=86400', YEAR = 'public, max-age=31536000, immutable';
const STATIC = new Map([
  ['/dmsans.woff2', asset('dmsans.woff2', 'font/woff2', YEAR)],
  ['/manifest.webmanifest', asset('manifest.webmanifest', 'application/manifest+json', DAY)],
  ['/icon-192.png', asset('icon-192.png', 'image/png', DAY)],
  ['/icon-512.png', asset('icon-512.png', 'image/png', DAY)],
  ['/apple-touch-icon.png', asset('apple-touch-icon.png', 'image/png', DAY)],
]);

export function handlerFromEnv(env = process.env) {
  const network = env.PROOFMATCH_NETWORK || 'testnet';
  if (!/^C[A-Z2-7]{55}$/.test(env.PROOFMATCH_CONTRACT || '')) throw new Error('PROOFMATCH_CONTRACT must be a contract id');
  if (!/^S[A-Z2-7]{55}$/.test(env.PROOFMATCH_SECRET || '')) throw new Error('PROOFMATCH_SECRET must be a funded secret key (S...)');
  return createHandler({
    contract: env.PROOFMATCH_CONTRACT, network, trustProxy: env.TRUST_PROXY === '1',
    horizon: env.HORIZON_URL || (network === 'mainnet' ? 'https://horizon.stellar.org' : 'https://horizon-testnet.stellar.org'),
    chain: makeChain({ contractId: env.PROOFMATCH_CONTRACT, secret: env.PROOFMATCH_SECRET, network, rpcUrl: env.STELLAR_RPC_URL }),
  });
}

// Dependencies are injected so the request paths can be tested without Horizon, RPC or proving.
export function createHandler({ contract: CONTRACT, network: NETWORK, horizon: HORIZON, chain, trustProxy = false, prover = prove, fetchFn = fetch }) {
// shortcut: in-memory per-IP limiter, resets on restart; move to the proxy/edge when there is more than one instance.
// shortcut: also per serverless instance on Vercel, so the effective limit is LIMIT x warm instances; add a WAF rule if abused.
const hits = new Map(); const WINDOW = 60_000, MAX_IPS = 10_000;
function limited(ip, bucket, LIMIT) {
  const key = `${bucket}:${ip}`, now = Date.now(), recent = (hits.get(key) || []).filter((t) => now - t < WINDOW);
  hits.delete(key); // re-insert so Map order = least recently active first
  if (hits.size >= MAX_IPS) hits.delete(hits.keys().next().value);
  recent.push(now); hits.set(key, recent);
  return recent.length > LIMIT;
}
const clientIp = (req) => (trustProxy && (req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim())) || req.socket.remoteAddress;

async function nativeBalance(accountId) {
  const r = await fetchFn(`${HORIZON}/accounts/${accountId}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`horizon ${r.status}`);
  const b = (await r.json()).balances.find((x) => x.asset_type === 'native');
  return toStroops(b.balance);
}

async function proveFromAccount({ accountId, threshold }) {
  accountId = typeof accountId === 'string' ? accountId.replace(/\s+/g, '').toUpperCase() : ''; // tolerate pasted whitespace and case
  if (!ACCOUNT.test(accountId || '')) return [400, { error: 'invalid_account' }];
  let t; try { t = toStroops(threshold); } catch (e) { return [400, { error: 'invalid_threshold', detail: e.message }]; }
  if (t === 0n) return [400, { error: 'invalid_threshold', detail: 'threshold must be > 0' }];

  const balance = await nativeBalance(accountId); // never logged, stored or returned
  if (balance === null) return [404, { error: 'account_not_found' }];
  if (balance < t) return [200, { verified: false, reason: 'below_threshold' }]; // no witness exists; not an error

  const { proof } = await prover(balance, t);
  const { txHash, value } = await chain.write('verify_and_store', addr(chain.attester), proofScVal(proofArg(proof)), u64(t), sym('XLM'));
  const id = Buffer.from(value).toString('hex');
  console.log(`proof stored id=${id} threshold=${t} tx=${txHash}`);
  return [200, { verified: true, id, url: `/v/${id}`, txHash, threshold: t.toString(), asset: 'XLM' }];
}

async function getCommitment(id) {
  const c = await chain.read('get', bytes(id)); // null when absent or expired
  return c && { threshold: c.threshold.toString(), asset: c.asset, attester: c.attester, stored_at: c.stored_at.toString() };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (stroops) => { const s = BigInt(stroops); const f = (s % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, ''); return (s / 10_000_000n).toLocaleString('en-US') + (f ? '.' + f : ''); };

function sharePage(id, c) {
  const body = c
    ? `<p class="ok">✓ Verified on-chain</p>
       <h1>Holds ≥ ${esc(fmt(c.threshold))} ${esc(c.asset)}</h1>
       <p>Groth16 proof checked by the ProofMatch contract on Stellar ${esc(NETWORK)} at ${esc(new Date(Number(c.stored_at) * 1000).toISOString().slice(0, 13))}:00Z (rounded to the hour).</p>
       <p class="warn"><b>What this does and doesn't prove.</b> The proof shows that a balance at or above the threshold was fed into the circuit by
       <code>${esc(c.attester)}</code>. The circuit can't see where that balance came from, so you are trusting that server to have read it from Horizon. It also doesn't show that the person sharing this link controls the wallet. The trusted setup was run by a single party, which is fine for a demo but not for anything real.</p>`
    : `<h1>No proof with this id</h1><p>It never existed, or its on-chain entry expired.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#111113"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="ProofMatch"><meta name="apple-mobile-web-app-status-bar-style" content="black">
<title>ProofMatch${c ? ` — holds ≥ ${esc(fmt(c.threshold))} ${esc(c.asset)}` : ''}</title>
<meta property="og:title" content="${c ? `Verified: holds ≥ ${esc(fmt(c.threshold))} ${esc(c.asset)}` : 'ProofMatch'}">
<style>@font-face{font-family:"DM Sans";src:url(/dmsans.woff2) format("woff2");font-weight:300 700}*{box-sizing:border-box}body{font:16px/1.55 "DM Sans",Arial,sans-serif;-webkit-font-smoothing:antialiased;margin:0;min-height:100vh;padding:3rem 1.25rem;color:#f0f0f2;background:radial-gradient(ellipse 80% 60% at 50% 30%,#1a1a2e 0%,#111113 70%) #111113}main{max-width:640px;margin:0 auto}h1{font-size:40px;font-weight:500;letter-spacing:-1.2px;line-height:1.05;margin:.3em 0 .5em}p{color:hsla(0,0%,100%,.6)}a{color:#f0f0f2}.ok{color:#4ade80;font-weight:500;font-size:.8em;letter-spacing:.1em;text-transform:uppercase}.warn{background:hsla(0,0%,100%,.06);border:1px solid hsla(0,0%,100%,.08);padding:1rem 1.25rem;border-radius:1em}.warn b{color:#f0f0f2;font-weight:500}code{font-family:ui-monospace,Menlo,monospace;word-break:break-all;font-size:.85em}small{color:hsla(0,0%,100%,.35)}</style>
</head><body><main><p><a href="/" style="text-decoration:none"><b>PROOF</b>MATCH</a></p>${body}<p><small>Proof id <code>${esc(id)}</code> · contract <a href="https://stellar.expert/explorer/${esc(NETWORK)}/contract/${esc(CONTRACT)}">${esc(CONTRACT.slice(0, 6))}…</a></small></p><p><a href="/">Make your own proof →</a></p></main></body></html>`;
}

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

async function handler(req, res) {
  const { pathname } = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(INDEX); }
    if (req.method === 'GET' && STATIC.has(pathname)) { const a = STATIC.get(pathname); res.writeHead(200, a.headers); return res.end(a.body); } // dmsans.woff2 is self-hosted: no third-party font requests
    if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { ok: true, contract: CONTRACT, network: NETWORK });
    if (req.method === 'POST' && pathname === '/api/prove-from-account') {
      if (limited(clientIp(req), 'prove', 5)) return json(res, 429, { error: 'rate_limited' });
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 4096) return json(res, 413, { error: 'too_large' }); }
      let body; try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'invalid_json' }); }
      const [code, out] = await proveFromAccount(body);
      return json(res, code, out);
    }
    const m = /^\/(v|api\/proof)\/([0-9a-f]{64})$/.exec(pathname);
    if (req.method === 'GET' && m && ID.test(m[2])) {
      if (limited(clientIp(req), 'read', 60)) return json(res, 429, { error: 'rate_limited' });
      const c = await getCommitment(m[2]);
      if (m[1] === 'api/proof') return json(res, c ? 200 : 404, c ? { id: m[2], ...c } : { error: 'not_found' });
      res.writeHead(c ? 200 : 404, { 'content-type': 'text/html' }); return res.end(sharePage(m[2], c));
    }
    json(res, 404, { error: 'not_found' });
  } catch (e) {
    console.error(`${req.method} ${pathname} failed: ${e.message}`);
    json(res, 500, { error: 'internal' }); // detail stays in the server log only
  }
}
return handler;
}
