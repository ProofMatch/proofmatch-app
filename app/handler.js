// ProofMatch request handler. Holds no key and no database: the terms are in the link, the money and its state are in the contract.
import { readFileSync } from 'node:fs';
import { StrKey } from '@stellar/stellar-sdk';
import { parseAmount } from './amount.js';
import { makeChain, ACTIONS, NAMED } from './chain.js';
import { cleanNote, decode, encode, MAX_PERIOD, MAX_STEPS, MIN_PERIOD } from './terms.js';
import { jobPage, messagePage, WALLETS } from './pages.js';

const file = (f) => readFileSync(new URL('public/' + f, import.meta.url));
// Fixed allow-list of static files (no path joins, so no traversal). Icons + manifest make the site installable on phones.
const asset = (f, type, cache) => ({ body: file(f), headers: { 'content-type': type, 'cache-control': cache } });
const DAY = 'public, max-age=86400', YEAR = 'public, max-age=31536000, immutable', REVALIDATE = 'no-cache';
const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8';
const STATIC = new Map([
  ['/', asset('index.html', HTML, REVALIDATE)],
  ['/home.js', asset('home.js', JS, REVALIDATE)],
  ['/app', { ...asset('app.html', HTML, REVALIDATE), body: file('app.html').toString().replace('<!--wallets-->', () => WALLETS) }],
  ['/site.css', asset('site.css', 'text/css; charset=utf-8', REVALIDATE)],
  ['/app.js', asset('app.js', JS, REVALIDATE)],
  ['/testwallet.js', asset('testwallet.js', JS, REVALIDATE)],
  ['/job.js', asset('job.js', JS, REVALIDATE)],
  ['/dmsans.woff2', asset('dmsans.woff2', 'font/woff2', YEAR)], // self-hosted: no third-party font requests
  ['/manifest.webmanifest', asset('manifest.webmanifest', 'application/manifest+json', DAY)],
  ['/og.png', asset('og.png', 'image/png', DAY)],
  ['/og-deal.png', asset('og-deal.png', 'image/png', DAY)],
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
  // Real money needs an audit and legal advice first. This is a stop, not a setting.
  if ((env.PROOFMATCH_NETWORK || 'testnet') !== 'testnet') throw new Error('ProofMatch runs on testnet only');
  if (!StrKey.isValidContract(env.PROOFMATCH_CONTRACT || '')) throw new Error('PROOFMATCH_CONTRACT must be a contract id');
  return createHandler({ contract: env.PROOFMATCH_CONTRACT, trustProxy: env.TRUST_PROXY === '1', origin: originFromEnv(env), chain: makeChain({ contractId: env.PROOFMATCH_CONTRACT, rpcUrl: env.STELLAR_RPC_URL || undefined }) });
}

// The chain is injected so the request paths can be tested without a network.
export function createHandler({ contract, chain, origin, trustProxy = false, clock = Date.now }) {
  const SECURITY = {
    'content-security-policy': [
      "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'", "manifest-src 'self'",
      "connect-src 'self' https://friendbot.stellar.org", 'frame-src https://albedo.link', "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
    ].join('; '),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer', // job links must not leak to the explorer or GitHub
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

  let health = { at: 0 }; // holds the promise, so a crowd asking at once is one question to Stellar
  function checkHealth() {
    if (Date.now() - health.at > 30_000) health = { at: Date.now(), ok: chain.token().then(Boolean, (e) => { console.error(`health: ${e.message}`); return false; }) };
    return health.ok;
  }

  const account = (a) => typeof a === 'string' && StrKey.isValidEd25519PublicKey(a);
  // Reasons a person can act on. Anything else is our problem: a bare 500, with the detail in the log.
  const EXPLAINED = new Set(['account_missing', 'worker_missing', 'not_enough', 'bad_terms', 'already_started', 'not_started', 'finished', 'not_funded', 'in_review', 'not_in_review', 'too_late', 'too_early', 'already_stopped', 'already_going', 'not_ours', 'not_accepted', 'busy']);
  const POSTS = {
    '/api/link': async ({ worker, amount, steps, period, note }) => {
      if (!account(worker)) return [400, { error: 'invalid_account' }];
      const a = typeof amount === 'string' && parseAmount(amount), n = cleanNote(note);
      if (!a) return [400, { error: 'invalid_amount' }];
      if (!n) return [400, { error: 'invalid_note' }];
      if (!Number.isInteger(steps) || steps < 1 || steps > MAX_STEPS) return [400, { error: 'invalid_steps' }];
      if (!Number.isInteger(period) || period < MIN_PERIOD || period > MAX_PERIOD) return [400, { error: 'invalid_period' }];
      if (!(await chain.exists(worker))) return [409, { error: 'account_missing' }]; // it could not be paid
      return [200, { url: `/j/${encode({ worker, amount: a, steps, period, note: n })}` }];
    },
    '/api/tx': async ({ action, account: who, code, step }) => {
      const terms = typeof code === 'string' && decode(code);
      if (!terms || !ACTIONS.has(action) || !account(who) || (NAMED.has(action) && !(Number.isInteger(step) && step >= 1 && step <= terms.steps))) return [400, { error: 'invalid_request' }];
      return [200, { xdr: await chain.prepare(action, who, terms, step) }];
    },
    '/api/submit': async ({ xdr }) => (typeof xdr === 'string' ? [200, await chain.submit(xdr)] : [400, { error: 'invalid_request' }]),
  };

  const send = (res, code, type, body, headers = {}) => { res.writeHead(code, { ...SECURITY, 'content-type': type, 'cache-control': 'no-store', ...headers }); res.end(body); };
  const json = (res, code, obj) => send(res, code, 'application/json', JSON.stringify(obj));
  const page = (res, code, title, text, headers) => send(res, code, HTML, messagePage(title, text, !!headers), headers);

  return async function handler(req, res) {
    let pathname; try { pathname = new URL(req.url, 'http://x').pathname; } catch { return json(res, 400, { error: 'invalid_request' }); }
    const isGet = req.method === 'GET' || req.method === 'HEAD'; // link previews often send HEAD
    const wantsPage = isGet && !pathname.startsWith('/api/');
    try {
      if (isGet && STATIC.has(pathname)) { const a = STATIC.get(pathname); return send(res, 200, a.headers['content-type'], a.body, a.headers); }
      if (isGet && pathname === '/api/health') { const ok = await checkHealth(); return json(res, ok ? 200 : 503, { ok, contract, network: 'testnet' }); }

      const run = req.method === 'POST' && Object.hasOwn(POSTS, pathname) && POSTS[pathname];
      if (run) {
        if (limited(clientIp(req), 'post', 30)) return json(res, 429, { error: 'rate_limited' });
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'json_required' }); // also blocks cross-site form posts
        let raw = ''; for await (const c of req) { raw += c; if (raw.length > 32_768) return json(res, 413, { error: 'too_large' }); }
        let body; try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'invalid_json' }); }
        if (!body || typeof body !== 'object') return json(res, 400, { error: 'invalid_json' });
        try { return json(res, ...(await run(body))); } catch (e) {
          if (!EXPLAINED.has(e.code)) throw e;
          return json(res, e.code === 'busy' ? 503 : 409, { error: e.code });
        }
      }

      const m = isGet && /^\/(j|api\/job)\/([\w-]{70,400})$/.exec(pathname);
      if (m) {
        if (limited(clientIp(req), 'read', 240)) return wantsPage ? page(res, 429, 'Too many requests', 'This page tries again in 30 seconds.', { refresh: '30' }) : json(res, 429, { error: 'rate_limited' });
        const terms = decode(m[2]);
        if (!terms) return wantsPage ? page(res, 404, 'This link is broken', 'Part of it is missing or was changed. Ask for it again, and do not start work on it.') : json(res, 404, { error: 'not_found' });
        const now = Math.floor(clock() / 1000), { job, ledger } = await chain.get(terms); // stamped before asking: a slow answer is as old as its question
        return wantsPage ? send(res, 200, HTML, jobPage({ code: m[2], terms, job, ledger, now, contract, origin })) : json(res, 200, { job, ledger, now });
      }
      if (wantsPage && /^\/[vp]\//.test(pathname)) return page(res, 410, 'This kind of link has been retired', 'ProofMatch now works one paid step at a time. Ask for a new link.');
      return wantsPage ? page(res, 404, 'Page not found', 'Check the link and try again.') : json(res, 404, { error: 'not_found' });
    } catch (e) {
      console.error(`${req.method} ${pathname.slice(0, 16)} failed: ${e.message}`); // detail stays in the server log only
      if (res.headersSent) return res.end();
      return wantsPage ? page(res, 503, 'We could not check this job', 'The Stellar network did not answer, so we don’t know if the next step is funded. This page tries again every 10 seconds. Do not start work until you see it.', { refresh: '10' }) : json(res, 500, { error: 'internal' });
    }
  };
}
