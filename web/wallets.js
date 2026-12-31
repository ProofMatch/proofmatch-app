// Wallets, our API, and the wording both pages share.
import freighter from '@stellar/freighter-api';
import albedo from '@albedo-link/intent';

export const $ = (id) => document.getElementById(id);
const TESTNET = 'Test SDF Network ; September 2015';

const MESSAGES = {
  rate_limited: 'Too many tries. Wait a minute, then try again.',
  busy: 'Stellar is busy. Nothing was sent. Try again in a minute.',
  invalid_amount: 'Enter an amount above 0, such as 1,500 or 0.5. Use a dot for decimals, up to 7 places.',
  invalid_note: 'Describe the job in up to 60 letters, numbers and basic punctuation. Links are not allowed.',
  not_enough: 'This wallet doesn’t have enough test XLM for that. Nothing moved.',
  invalid_steps: 'Choose between 1 and 50 steps.',
  bad_terms: 'You can’t hire your own wallet. Use a different wallet as the client.',
  worker_missing: 'The worker’s wallet no longer exists on Stellar testnet, so it could not be paid. Ask them for a new link.',
  already_started: 'This job has already started.', not_started: 'This job hasn’t started yet.', finished: 'There’s nothing left to do here. Reload to see how it stands.',
  not_funded: 'The next step isn’t funded, so there’s nothing to hand over.', in_review: 'The last step is still waiting for an answer.', not_in_review: 'No step is waiting for an answer right now.',
  too_late: 'The time for this has passed.', too_early: 'The time isn’t up yet.', already_stopped: 'The job is already stopped.', already_going: 'The job is already going.',
  not_accepted: 'Stellar did not accept the transaction. It may have waited too long for your signature. Try again.',
};
export class Friendly extends Error {}
export const explain = (e) => (e instanceof Friendly ? e.message : 'Something went wrong. Check your connection and try again.');
export const say = (text = '', kind = '') => { const el = $('status'); el.className = `status ${kind}`; el.textContent = text; if (text) el.scrollIntoView({ block: 'nearest' }); };
if (matchMedia('(pointer:coarse)').matches) $('wallets').querySelector('.wallets').prepend(document.querySelector('[data-wallet=albedo]')); // phones have no extensions

export async function api(path, body) {
  const r = await fetch(path, body === undefined ? { cache: 'no-store', signal: AbortSignal.timeout(20_000) } : { method: 'POST', signal: AbortSignal.timeout(70_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Friendly(MESSAGES[j.error] || 'Our server had a problem. Try again in a minute.'), { code: j.error });
  return j;
}

const declined = () => { throw new Friendly('You did not approve it in your wallet, so nothing was sent.'); };

// A closed or blocked wallet window never reports back, so every wait on a wallet can be cancelled. Whatever arrives later is ignored.
let stop = null;
const waiting = (p, visible = true) => {
  $('cancel').hidden = !visible;
  return Promise.race([p, new Promise((_, no) => { stop = () => no(new Friendly('Cancelled. Nothing was sent.')); })]).finally(() => { stop = null; $('cancel').hidden = true; $('albedo-sign').hidden = true; });
};
$('cancel').onclick = () => stop?.();

const connect = {
  async varial() {
    if (!(await freighter.isConnected()).isConnected) throw new Friendly('Varial (formerly Freighter) was not found. Install it from varialwallet.com and reload, or use Albedo.');
    const { address, error } = await freighter.requestAccess();
    if (error || !address) throw new Friendly('Varial did not share an account. Unlock it and approve the request.');
    if ((await freighter.getNetwork()).networkPassphrase !== TESTNET) throw new Friendly('Varial is on another network. In Varial, open Settings, then Network, and choose Test Net. Then try again.');
    return { address, sign: async (xdr) => { const r = await freighter.signTransaction(xdr, { networkPassphrase: TESTNET, address }); return r.error ? declined() : r.signedTxXdr; } };
  },
  async albedo() {
    const { pubkey } = await albedo.publicKey({}).catch(() => { throw new Friendly('Albedo did not share an account. Allow pop-ups for this site and try again.'); });
    return { address: pubkey, sign: async (xdr) => {
      const b = $('albedo-sign'); say(`One more step: approve it in Albedo. ${hint}`.trim()); b.hidden = false; b.focus(); // phones block pop-ups that do not come straight from a tap
      await new Promise((done) => { b.onclick = () => { b.hidden = true; done(); }; });
      say(WAIT.albedo, 'spin');
      return (await albedo.tx({ xdr, pubkey, network: 'testnet', submit: false }).catch(declined)).signed_envelope_xdr;
    } };
  },
  async test(side) {
    const w = (await import('/testwallet.js')).open(side);
    if (!w) throw new Friendly('This browser won’t save a test wallet, so any payment made with it would be lost. Allow site data, or use Albedo.');
    if (side === 'worker') localStorage.setItem('pm:test', w.address);
    return w;
  },
};
const WAIT = { varial: 'Waiting for Varial…', albedo: 'Waiting for Albedo. No window, or closed it? Press Cancel and try again. You may need to allow pop-ups.', test: 'Opening your test wallet…' };

// The wallets this browser has used: tells people "this is your wallet" without asking again. Never sent anywhere.
const ME = 'pm:me';
export const mine = () => { try { const a = JSON.parse(localStorage.getItem(ME)); return Array.isArray(a) ? a : []; } catch { return []; } };
const remember = (a) => { try { localStorage.setItem(ME, JSON.stringify([...new Set([a, ...mine()])].slice(0, 20))); } catch { /* storage blocked */ } };
// Someone trying it alone plays the client too, with a second test wallet.
export const solo = (worker) => { try { return localStorage.getItem('pm:test') === worker; } catch { return false; } };

/** Opens a dialog; resolves with what was pressed, or null for Cancel and Escape. */
export const ask = (dialog, buttons) => new Promise((done) => {
  const end = (v) => { dialog.onclose = null; dialog.close(); done(v); };
  dialog.onclose = () => { if (!dialog.open) done(null); }; // the event comes late: it may be about the previous time
  dialog.querySelector('[data-close]').onclick = () => end(null);
  buttons.forEach((b) => { b.onclick = () => end(b); });
  dialog.showModal();
});

let kind = null, held = null, hint = '';
export const forget = () => { kind = held = null; };
/** Wallets show contract calls in raw units. Said just before the wallet opens, because we can't change its screen. */
export const explainSigning = (text) => { hint = text; };
/** The wallet to use, asking once per page. */
export async function wallet(side, why = '') {
  say();
  if (!kind) {
    $('wallets-why').textContent = why;
    const b = await ask($('wallets'), [...document.querySelectorAll('[data-wallet]')]);
    if (!b) throw new Friendly('');
    kind = b.dataset.wallet;
  }
  say(WAIT[kind], 'spin');
  try {
    const w = held ?? await waiting(connect[kind](side), kind !== 'test'); remember(w.address);
    if (kind === 'albedo') held = w; // it asks for a password every time, so ask who they are once per page
    return { address: w.address, sign: (xdr) => waiting(Promise.resolve(w.sign(xdr)), kind !== 'test') };
  } catch (e) { kind = null; throw e; }
}

/** Runs fn; if it says the wallet does not exist on testnet yet, fills it with free test XLM and keeps trying. */
export async function funded(address, fn) {
  try { return await fn(); } catch (e) { if (e.code !== 'account_missing') throw e; }
  say('Getting free test XLM for this wallet. This can take up to a minute…', 'spin');
  // The service is often slow and sometimes drops the connection, so its answer isn't waited for: only the wallet turning up counts.
  // Asking again is harmless, it fills each wallet once.
  for (let i = 0; i < 20; i++) {
    if (i % 6 === 0) fetch(`https://friendbot.stellar.org/?addr=${address}`, { signal: AbortSignal.timeout(60_000) }).catch(() => {});
    await new Promise((d) => setTimeout(d, 4_000)); // slow enough for our own rate limit
    try { return await fn(); } catch (e) { if (e.code !== 'account_missing') throw e; }
  }
  throw new Friendly('The free test XLM service isn’t answering. Try again in a few minutes.');
}
