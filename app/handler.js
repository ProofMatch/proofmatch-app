// ProofMatch request handler: wallet sign-in -> Horizon balance -> Groth16 proof -> on-chain verify+anchor -> /v/:id
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import { prove, proofArg } from './zk.js';
import { toStroops } from './amount.js';
import { makeChain, bytes, proofScVal, str, sym, u64 } from './chain.js';
import { makeAuth, controls } from './auth.js';
import { sharePage, messagePage } from './pages.js';

const HORIZON_TIMEOUT = 8_000, REQUEST_BUDGET = 52_000; // answer before Vercel's 60 s limit cuts us off
const file = (f) => readFileSync(new URL('public/' + f, import.meta.url));
// Fixed allow-list of static files (no path joins, so no traversal). Icons + manifest make the site installable on phones.
const asset = (f, type, cache) => ({ body: file(f), headers: { 'content-type': type, 'cache-control': cache } });
const DAY = 'public, max-age=86400', YEAR = 'public, max-age=31536000, immutable', REVALIDATE = 'no-cache';
const LOW_FEES = toStroops('50'); // several hundred proofs of warning
const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8';
const STATIC = new Map([
  ['/', asset('index.html', HTML, REVALIDATE)],
  ['/app', asset('app.html', HTML, REVALIDATE)],
  ['/site.css', asset('site.css', 'text/css; charset=utf-8', REVALIDATE)],
  ['/app.js', asset('app.js', JS, REVALIDATE)],
  ['/testwallet.js', asset('testwallet.js', JS, REVALIDATE)],
  ['/share.js', asset('share.js', JS, REVALIDATE)],
  ['/dmsans.woff2', asset('dmsans.woff2', 'font/woff2', YEAR)], // self-hosted: no third-party font requests
  ['/manifest.webmanifest', asset('manifest.webmanifest', 'application/manifest+json', DAY)],
  ['/og.png', asset('og.png', 'image/png', DAY)],
  ['/icon-192.png', asset('icon-192.png', 'image/png', DAY)],
  ['/icon-512.png', asset('icon-512.png', 'image/png', DAY)],
  ['/apple-touch-icon.png', asset('apple-touch-icon.png', 'image/png', DAY)],
]);

export function originFromEnv(env) {
  if (env.PUBLIC_ORIGIN) return new URL(env.PUBLIC_ORIGIN).origin;
  if (env.VERCEL_ENV === 'preview' && env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return `http://localhost:${env.PORT || 3000}`;
}

export function handlerFromEnv(env = process.env) {
  const network = env.PROOFMATCH_NETWORK || 'testnet';
  if (!['testnet', 'mainnet'].includes(network)) throw new Error('PROOFMATCH_NETWORK must be testnet or mainnet');
  for (const k of ['PROOFMATCH_CONTRACT', ...(env.PROOFMATCH_LEGACY_CONTRACT ? ['PROOFMATCH_LEGACY_CONTRACT'] : [])]) {
    if (!StrKey.isValidContract(env[k] || '')) throw new Error(`${k} must be a contract id`);
  }
  if (!StrKey.isValidEd25519SecretSeed(env.PROOFMATCH_SECRET || '')) throw new Error('PROOFMATCH_SECRET must be a funded secret key (S...)');
  return createHandler({
    contract: env.PROOFMATCH_CONTRACT, network, trustProxy: env.TRUST_PROXY === '1', secret: env.PROOFMATCH_SECRET, origin: originFromEnv(env),
    horizon: env.HORIZON_URL || (network === 'mainnet' ? 'https://horizon.stellar.org' : 'https://horizon-testnet.stellar.org'),
    chain: makeChain({ contractId: env.PROOFMATCH_CONTRACT, legacyContractId: env.PROOFMATCH_LEGACY_CONTRACT, secret: env.PROOFMATCH_SECRET, network, rpcUrl: env.STELLAR_RPC_URL }),
  });
}

// A note is shown on a public page under a "verified" banner: plain words only, no links, no control or bidi characters.
export function cleanNote(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  return [...s].length <= 60 && /^[\p{L}\p{M}\p{N} #&'’,.()-]*$/u.test(s) && !/[^\s.]\.[^\s.]/.test(s) ? s : null;
}

// Dependencies are injected so the request paths can be tested without Horizon, RPC or proving.
export function createHandler({ contract, network, horizon, chain, secret, origin, trustProxy = false, prover = prove, fetchFn = fetch }) {
  const auth = makeAuth({ secret, network, origin, fetchAccount });

  const SECURITY = {
    'content-security-policy': [
      "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'", "manifest-src 'self'",
      `connect-src 'self' ${new URL(horizon).origin} https://friendbot.stellar.org`, 'frame-src https://albedo.link',
      "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
    ].join('; '),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer', // proof links must not leak to the explorer or GitHub
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  };

  // shortcut: in-memory per-IP limiter, resets on restart and is per serverless instance on Vercel,
  // so the effective limit is LIMIT x warm instances; add a WAF rule if abused.
  const hits = new Map(), WINDOW = 60_000, MAX_IPS = 10_000;
  function limited(ip, bucket, limit) {
    const key = `${bucket}:${ip}`, now = Date.now(), recent = (hits.get(key) || []).filter((t) => now - t < WINDOW);
    hits.delete(key); // re-insert so Map order = least recently active first
    if (hits.size >= MAX_IPS) hits.delete(hits.keys().next().value);
    if (recent.length < limit) recent.push(now); // cap the array: a flood must not grow memory
    else { hits.set(key, recent); return true; }
    hits.set(key, recent);
    return false;
  }
  // Only the header our proxy overwrites. Any other (cf-connecting-ip, x-real-ip) is the client's to invent.
  const clientIp = (req) => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;

  async function fetchAccount(accountId) {
    const get = () => fetchFn(`${horizon}/accounts/${accountId}`, { signal: AbortSignal.timeout(HORIZON_TIMEOUT) });
    let r = await get().catch(() => null);
    if (!r || r.status >= 500) r = await get(); // a read is safe to repeat once
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`horizon ${r.status}`);
    return r.json();
  }

  const xlm = (account) => toStroops(account.balances.find((b) => b.asset_type === 'native').balance);

  async function createProof({ account, signers }, t, note) {
    const deadline = Date.now() + REQUEST_BUDGET;
    const onChain = await fetchAccount(account);
    if (!onChain) return [404, { error: 'account_not_found' }];
    if (!controls(onChain, signers)) return [401, { error: 'sign_in_required' }]; // signer removed since sign-in
    const balance = xlm(onChain); // never logged, stored or returned
    if (balance < t) return [200, { verified: false, reason: 'below_threshold' }]; // no witness exists; not an error

    const { proof } = await prover(balance, t);
    const p = proofArg(proof), id = createHash('sha256').update(Buffer.from(p.a + p.b + p.c, 'hex')).digest('hex'); // as the contract computes it
    const result = { id, url: `/v/${id}`, threshold: t.toString(), asset: 'XLM', note };
    // Counted only here, where a fee is about to be paid: requests that cost nothing must not lock others out.
    if (limited('all', 'global', 30)) return [503, { error: 'busy' }];
    let txHash;
    try { ({ txHash } = await chain.write('verify_and_store', [proofScVal(p), u64(t), sym('XLM'), str(note)], deadline)); } catch (e) {
      if (e.code === 'BUSY') return [503, { error: 'busy' }];
      if (e.code !== 'UNCONFIRMED') throw e;
      console.error(`proof unconfirmed id=${id} tx=${e.txHash}`);
      return [202, { ...result, pending: true, txHash: e.txHash }]; // it may still land: hand over the link, never invite a second payment
    }
    console.log(`proof stored id=${id} threshold=${t} tx=${txHash}`); // never the account: that would link it to the proof
    return [200, { verified: true, ...result, txHash }];
  }

  // A double-click or client retry while a proof is being made joins it instead of paying for a second one.
  const inFlight = new Map();
  function createProofOnce(session, t, note) {
    const key = JSON.stringify([session.account, session.signers, t.toString(), note]);
    if (!inFlight.has(key)) inFlight.set(key, createProof(session, t, note).finally(() => inFlight.delete(key)));
    return inFlight.get(key);
  }

  async function getProof(id) {
    let c = await chain.read('get', bytes(id)), legacy = false; // null when absent or expired
    if (!c && chain.readLegacy) { c = await chain.readLegacy('get', bytes(id)); legacy = true; }
    // The proving key is public, so anyone can prove an invented balance and store it in a contract that accepts
    // any attester. A proof only means something if the attester that read the balance is ours.
    if (!c || c.attester !== chain.attester) return null;
    return { threshold: c.threshold.toString(), asset: c.asset, note: String(c.note ?? ''), attester: c.attester, stored_at: c.stored_at.toString(), wallet_verified: !legacy };
  }

  let health = { at: 0 };
  async function checkHealth() {
    if (Date.now() - health.at > 30_000) {
      let ok = false;
      try { ok = (await chain.read('attester')) === chain.attester; } catch (e) { console.error(`health: ${e.message}`); }
      if (!ok) console.error('health: contract unreachable, or its attester is not PROOFMATCH_SECRET');
      let fees = 'unknown'; // proofs stop when the attester cannot pay, so warn while there is time to refill
      try { const a = await fetchAccount(chain.attester); fees = a && xlm(a) >= LOW_FEES ? 'ok' : 'low'; } catch (e) { console.error(`health: ${e.message}`); }
      health = { at: Date.now(), ok, fees };
    }
    return health;
  }

  const POSTS = {
    '/api/auth/challenge': { bucket: 'auth', limit: 20, run: async (req, { account }) => {
      if (typeof account !== 'string' || !StrKey.isValidEd25519PublicKey(account)) return [400, { error: 'invalid_account' }];
      const { xdr, cookies } = auth.challenge(account);
      return [200, { xdr, passphrase: auth.passphrase }, cookies];
    } },
    '/api/auth/verify': { bucket: 'auth', limit: 20, run: async (req, { xdr }) => {
      if (typeof xdr !== 'string') return [400, { error: 'invalid_request' }];
      const r = await auth.verify(req, xdr);
      return r.error ? [401, { error: r.error }] : [200, { account: r.account }, r.cookies];
    } },
    '/api/auth/logout': { bucket: 'auth', limit: 20, run: async () => [200, { ok: true }, auth.logout()] },
    '/api/proofs': { bucket: 'prove', limit: 5, run: async (req, body) => {
      const session = auth.session(req);
      if (!session) return [401, { error: 'sign_in_required' }];
      // Another tab may have signed in with a different wallet. Never prove one the user is not looking at.
      if (body.account !== undefined && body.account !== session.account) return [409, { error: 'account_changed' }];
      let t; try { t = toStroops(body.threshold); } catch (e) { return [400, { error: 'invalid_threshold', detail: e.message }]; }
      if (t === 0n) return [400, { error: 'invalid_threshold', detail: 'threshold must be > 0' }];
      const note = cleanNote(body.note);
      if (note === null) return [400, { error: 'invalid_note' }];
      // Every proof costs us a fee, so also cap what one account can ask for.
      if (limited(session.account, 'account', 5)) return [429, { error: 'rate_limited' }];
      return createProofOnce(session, t, note);
    } },
  };

  const send = (res, code, type, body, headers = {}) => { res.writeHead(code, { ...SECURITY, 'content-type': type, 'cache-control': 'no-store', ...headers }); res.end(body); };
  const json = (res, code, obj, cookies) => send(res, code, 'application/json', JSON.stringify(obj), cookies ? { 'set-cookie': cookies } : {});
  const page = (res, code, title, text) => send(res, code, HTML, messagePage(title, text));

  return async function handler(req, res) {
    let pathname; try { pathname = new URL(req.url, 'http://x').pathname; } catch { return json(res, 400, { error: 'invalid_request' }); }
    const isGet = req.method === 'GET' || req.method === 'HEAD'; // link previews often send HEAD
    const wantsPage = isGet && !pathname.startsWith('/api/');
    try {
      if (isGet && STATIC.has(pathname)) { const a = STATIC.get(pathname); return send(res, 200, a.headers['content-type'], a.body, a.headers); }
      if (isGet && pathname === '/api/health') { const { ok, fees } = await checkHealth(); return json(res, ok ? 200 : 503, { ok, fees, contract, network }); }
      if (isGet && pathname === '/api/session') return json(res, 200, { account: auth.session(req)?.account ?? null, network, horizon });

      const route = req.method === 'POST' && Object.hasOwn(POSTS, pathname) && POSTS[pathname];
      if (route) {
        if (limited(clientIp(req), route.bucket, route.limit)) return json(res, 429, { error: 'rate_limited' });
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'json_required' }); // also blocks cross-site form posts
        let raw = ''; for await (const c of req) { raw += c; if (raw.length > 8192) return json(res, 413, { error: 'too_large' }); }
        let body; try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'invalid_json' }); }
        if (!body || typeof body !== 'object') return json(res, 400, { error: 'invalid_json' });
        return json(res, ...(await route.run(req, body)));
      }

      const m = isGet && /^\/(v|api\/proof)\/([0-9a-f]{64})$/.exec(pathname);
      if (m) {
        if (limited(clientIp(req), 'read', 60)) return wantsPage ? page(res, 429, 'Too many requests', 'Wait a minute, then reload this page.') : json(res, 429, { error: 'rate_limited' });
        const c = await getProof(m[2]);
        const cache = c ? { 'cache-control': 'public, max-age=60, s-maxage=300' } : {}; // a stored proof never changes
        if (!wantsPage) return send(res, c ? 200 : 404, 'application/json', JSON.stringify(c ? { id: m[2], ...c } : { error: 'not_found' }), cache);
        return c ? send(res, 200, HTML, sharePage({ id: m[2], c, contract, network, origin }), cache)
          : page(res, 404, 'No valid proof here', 'This link does not match a current ProofMatch proof. It may be mistyped, expired or fake, so do not rely on it. If it was made in the last minute, reload the page. Otherwise ask the sender for a new one.');
      }
      return wantsPage ? page(res, 404, 'Page not found', 'Check the link and try again.') : json(res, 404, { error: 'not_found' });
    } catch (e) {
      console.error(`${req.method} ${pathname} failed: ${e.message}`); // detail stays in the server log only
      if (res.headersSent) return res.end();
      return wantsPage ? page(res, 503, 'We could not check this proof', 'The Stellar network did not answer. This says nothing about the proof itself. Try again in a minute.') : json(res, 500, { error: 'internal' });
    }
  };
}
