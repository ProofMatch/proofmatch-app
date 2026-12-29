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
  bad_terms: 'You can’t lock money for your own wallet. Use a different wallet as the client.',
  worker_missing: 'The worker’s wallet no longer exists on Stellar testnet, so it could not be paid. Ask them for a new link.',
  already_locked: 'The money is already locked.', not_locked: 'The money is not locked yet.', finished: 'This payment is already finished.',
  already_objected: 'The client objected, so this is not possible now.', too_late: 'The deadline has passed, so it is too late to object.', too_early: 'The deadline has not passed yet.',
  not_accepted: 'Stellar did not accept the transaction. It may have waited too long for your signature. Try again.',
  worker_can: 'This is the worker’s wallet, the one wallet that may send the money back. Try it with any other.',
};
export class Friendly extends Error {}
export const explain = (e) => (e instanceof Friendly ? e.message : 'Something went wrong. Check your connection and try again.');
export const say = (text = '', kind = '') => { const el = $('status'); el.className = `status ${kind}`; el.textContent = text; };

export async function api(path, body) {
  const r = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Friendly(MESSAGES[j.error] || 'Our server had a problem. Try again in a minute.'), { code: j.error });
  return j;
}

const declined = () => { throw new Friendly('You did not approve it in your wallet, so nothing was sent.'); };
const tap = (text) => new Promise((done) => {
  const b = $('albedo-sign'); say(text); b.hidden = false; b.focus();
  b.onclick = () => { b.hidden = true; done(); };
});
const connect = {
  async varial() {
    if (!(await freighter.isConnected()).isConnected) throw new Friendly('Varial (formerly Freighter) was not found. Install it from varialwallet.com and reload, or use Albedo.');
    const { address, error } = await freighter.requestAccess();
    if (error || !address) throw new Friendly('Varial did not share an account. Unlock it and approve the request.');
    if ((await freighter.getNetwork()).networkPassphrase !== TESTNET) throw new Friendly('Varial is on another network. In Varial, open Settings, then Network, and choose Test Net. Then try again.');
    return { address, sign: async (xdr) => { const r = await freighter.signTransaction(xdr, { networkPassphrase: TESTNET, address }); return r.error ? declined() : r.signedTxXdr; } };
  },
  async albedo() {
    say('Waiting for Albedo. No window? Allow pop-ups for this site, then try again.', 'spin');
    const { pubkey } = await albedo.publicKey({}).catch(() => { throw new Friendly('Albedo did not share an account. Allow pop-ups for this site and try again.'); });
    return { address: pubkey, sign: async (xdr) => {
      await tap('One more step: approve it in Albedo.'); // phones block pop-ups that do not come straight from a tap
      say('Waiting for Albedo…', 'spin');
      return (await albedo.tx({ xdr, pubkey, network: 'testnet', submit: false }).catch(declined)).signed_envelope_xdr;
    } };
  },
  test: async (side) => (await import('/testwallet.js')).open(side),
};

// The wallets this browser has used: tells the worker "this is your wallet" without asking again. Never sent anywhere.
const ME = 'pm:me';
export const mine = () => { try { const a = JSON.parse(localStorage.getItem(ME)); return Array.isArray(a) ? a : []; } catch { return []; } };
const remember = (a) => { try { localStorage.setItem(ME, JSON.stringify([...new Set([a, ...mine()])].slice(0, 20))); } catch { /* storage blocked */ } };

// Someone trying it alone plays the client too, with a second test wallet.
export const solo = (worker) => { try { return localStorage.getItem('pm:test') === worker; } catch { return false; } };

let kind = null;
/** Shows the wallet choices, unless one was already picked on this page. */
export async function wallet(side) {
  if (!kind) {
    say(); $('wallets').hidden = false; $('wallets').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('wallets').focus({ preventScroll: true });
    kind = await new Promise((done) => { document.querySelectorAll('[data-wallet]').forEach((b) => { b.onclick = () => done(b.dataset.wallet); }); });
    $('wallets').hidden = true;
  }
  say(kind === 'varial' ? 'Waiting for Varial…' : 'Opening your wallet…', 'spin');
  try { const w = await connect[kind](side); remember(w.address); if (kind === 'test' && side === 'worker') try { localStorage.setItem('pm:test', w.address); } catch { /* storage blocked */ } return w; } catch (e) { kind = null; throw e; }
}

/** Runs fn; if it says the wallet does not exist on testnet yet, fills it with free test XLM and tries once more. */
export async function funded(address, fn) {
  try { return await fn(); } catch (e) {
    if (e.code !== 'account_missing') throw e;
    say('Getting free test XLM for this wallet…', 'spin');
    const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`).catch(() => null);
    if (!r?.ok) throw new Friendly('The free test XLM service is busy. Try again in a minute.');
    for (let i = 0; ; i++) try { return await fn(); } catch (again) { if (again.code !== 'account_missing' || i === 5) throw again; await new Promise((d) => setTimeout(d, 1500)); }
  }
}
