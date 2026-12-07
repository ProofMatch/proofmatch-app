// ProofMatch server: Horizon balance -> Groth16 proof -> on-chain verify+anchor -> /v/:id
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { prove, proofArg, toStroops } from './zk.js';

const PORT = Number(process.env.PORT || 3000);
const CONTRACT = process.env.PROOFMATCH_CONTRACT;
const SOURCE = process.env.PROOFMATCH_SOURCE || 'proofmatch-deployer'; // stellar CLI identity name, not a secret
const NETWORK = process.env.PROOFMATCH_NETWORK || 'testnet';
const HORIZON = process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
if (!/^C[A-Z2-7]{55}$/.test(CONTRACT || '')) { console.error('PROOFMATCH_CONTRACT must be a contract id'); process.exit(1); }

const ACCOUNT = /^G[A-Z2-7]{55}$/;
const ID = /^[0-9a-f]{64}$/;
const INDEX = readFileSync(new URL('public/index.html', import.meta.url));

const stellar = (args) => new Promise((resolve, reject) =>
  execFile('stellar', ['contract', 'invoke', '--id', CONTRACT, '--source', SOURCE, '--network', NETWORK, ...args],
    { timeout: 120_000 }, (err, stdout, stderr) => err ? reject(new Error(stderr.trim().split('\n').pop() || err.message)) : resolve({ stdout, stderr })));

// One source account -> concurrent sends race its sequence number. Serialize every send.
let queue = Promise.resolve();
const send = (args) => { const r = queue.then(() => stellar(['--send=yes', ...args])); queue = r.catch(() => {}); return r; };

// shortcut: in-memory per-IP limiter, resets on restart; move to the proxy/edge when there is more than one instance.
const hits = new Map(); const WINDOW = 60_000, LIMIT = 5, MAX_IPS = 10_000;
function limited(ip) {
  const now = Date.now(), recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW);
  hits.delete(ip); // re-insert so Map order = least recently active first
  if (hits.size >= MAX_IPS) hits.delete(hits.keys().next().value);
  recent.push(now); hits.set(ip, recent);
  return recent.length > LIMIT;
}
const clientIp = (req) => (process.env.TRUST_PROXY === '1' && (req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim())) || req.socket.remoteAddress;

async function nativeBalance(accountId) {
  const r = await fetch(`${HORIZON}/accounts/${accountId}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`horizon ${r.status}`);
  const b = (await r.json()).balances.find((x) => x.asset_type === 'native');
  return toStroops(b.balance);
}

async function proveFromAccount({ accountId, threshold }) {
  if (!ACCOUNT.test(accountId || '')) return [400, { error: 'invalid_account' }];
  let t; try { t = toStroops(threshold); } catch (e) { return [400, { error: 'invalid_threshold', detail: e.message }]; }
  if (t === 0n) return [400, { error: 'invalid_threshold', detail: 'threshold must be > 0' }];

  const balance = await nativeBalance(accountId); // never logged, stored or returned
  if (balance === null) return [404, { error: 'account_not_found' }];
  if (balance < t) return [200, { verified: false, reason: 'below_threshold' }]; // no witness exists; not an error

  const { proof } = await prove(balance, t);
  const { stdout, stderr } = await send(['--', 'verify_and_store', '--attester', SOURCE,
    '--proof', JSON.stringify(proofArg(proof)), '--threshold', t.toString(), '--asset', 'XLM']);
  const id = JSON.parse(stdout.trim());
  const txHash = (/([0-9a-f]{64})/.exec(stderr) || [])[1] || null;
  console.log(`proof stored id=${id} threshold=${t} tx=${txHash}`);
  return [200, { verified: true, id, url: `/v/${id}`, txHash, threshold: t.toString(), asset: 'XLM' }];
}

async function getCommitment(id) {
  const { stdout } = await stellar(['--send=no', '--', 'get', '--id', id]);
  return JSON.parse(stdout.trim()); // null when absent or expired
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
<title>ProofMatch${c ? ` — holds ≥ ${esc(fmt(c.threshold))} ${esc(c.asset)}` : ''}</title>
<meta property="og:title" content="${c ? `Verified: holds ≥ ${esc(fmt(c.threshold))} ${esc(c.asset)}` : 'ProofMatch'}">
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:3rem auto;padding:0 1rem;color:#111}.ok{color:#15803d;font-weight:600}.warn{background:#fef3c7;padding:.75rem 1rem;border-radius:8px}code{word-break:break-all;font-size:.85em}</style>
</head><body>${body}<p><small>Proof id <code>${esc(id)}</code> · contract <a href="https://stellar.expert/explorer/${esc(NETWORK)}/contract/${esc(CONTRACT)}">${esc(CONTRACT.slice(0, 6))}…</a></small></p><p><a href="/">Make your own</a></p></body></html>`;
}

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(INDEX); }
    if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { ok: true, contract: CONTRACT, network: NETWORK });
    if (req.method === 'POST' && pathname === '/api/prove-from-account') {
      if (limited(clientIp(req))) return json(res, 429, { error: 'rate_limited' });
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 4096) return json(res, 413, { error: 'too_large' }); }
      let body; try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'invalid_json' }); }
      const [code, out] = await proveFromAccount(body);
      return json(res, code, out);
    }
    const m = /^\/(v|api\/proof)\/([0-9a-f]{64})$/.exec(pathname);
    if (req.method === 'GET' && m && ID.test(m[2])) {
      const c = await getCommitment(m[2]);
      if (m[1] === 'api/proof') return json(res, c ? 200 : 404, c ? { id: m[2], ...c } : { error: 'not_found' });
      res.writeHead(c ? 200 : 404, { 'content-type': 'text/html' }); return res.end(sharePage(m[2], c));
    }
    json(res, 404, { error: 'not_found' });
  } catch (e) {
    console.error(`${req.method} ${pathname} failed: ${e.message}`);
    json(res, 500, { error: 'internal' }); // detail stays in the server log only
  }
}).listen(PORT, () => console.log(`ProofMatch on http://localhost:${PORT} contract=${CONTRACT}`));
