import freighter from '@stellar/freighter-api';
import albedo from '@albedo-link/intent';
import { toStroops, parseAmount, fmt } from '../app/amount.js';
import { wireShare } from './share.js';

const $ = (id) => document.getElementById(id);
const PRESETS = ['10', '100', '1000', '10000', '100000'];
let session, balance = null; // balance: stroops, read by this browser straight from Stellar, never sent anywhere

const MESSAGES = {
  rate_limited: 'Too many tries. Wait a minute, then try again.',
  challenge_expired: 'That sign-in request expired. Choose your wallet again.',
  bad_signature: 'The signature does not give control of this account. Sign with a key that can approve payments from it.',
  account_not_found: 'This account does not exist on Stellar testnet yet.',
  invalid_threshold: 'Enter an amount above 0, such as 1,500 or 0.5. Use a dot for decimals, up to 7 places.',
  account_changed: 'You signed in with a different wallet in another tab. Check the account above, then try again.',
  busy: 'Many people are making proofs right now. Nothing was sent. Try again in a minute.',
  invalid_note: '“Made for” can use up to 60 letters, numbers and basic punctuation. Links are not allowed.',
  sign_in_required: 'Your sign-in expired. Sign in again.',
};
class Friendly extends Error {}
const explain = (e) => (e instanceof Friendly ? e.message : 'Something went wrong. Check your connection and try again.');

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Friendly(MESSAGES[j.error] || 'Our server had a problem. Try again in a minute.'), { code: j.error });
  return j;
}
const status = (el, text = '', kind = '') => { el.className = `status ${kind}`; el.textContent = text; };
const show = (id) => { for (const s of ['loading', 'signin', 'signedin']) $(s).hidden = s !== id; };

/* ---------- sign in ---------- */

const wallets = {
  async freighter({ passphrase }) {
    if (!(await freighter.isConnected()).isConnected) throw new Friendly('Varial (formerly Freighter) was not found. Install it from varialwallet.com and reload, or use Albedo.');
    const { address, error } = await freighter.requestAccess();
    if (error || !address) throw new Friendly('Varial did not share an account. Unlock it and approve the request.');
    const net = await freighter.getNetwork();
    if (net.networkPassphrase !== passphrase) throw new Friendly(`Varial is on another network. In Varial, open Settings, then Network, and choose ${session.network === 'mainnet' ? 'Main Net' : 'Test Net'}. Then try again.`);
    return { address, sign: async (xdr) => {
      const r = await freighter.signTransaction(xdr, { networkPassphrase: passphrase, address });
      if (r.error) throw new Friendly('You did not sign the request, so you are not signed in.');
      return r.signedTxXdr;
    } };
  },
  async albedo() {
    const { pubkey } = await albedo.publicKey({}).catch(() => { throw new Friendly('Albedo did not share an account. Allow pop-ups for this site and try again.'); });
    return { address: pubkey, sign: async (xdr) => {
      // Phones block pop-ups that do not come straight from a tap, so the second one gets its own.
      await tap($('albedo-sign'), 'One more step: sign the request in Albedo.');
      status($('signin-status'), 'Waiting for Albedo. No window? Allow pop-ups for this site, then choose Albedo again.', 'spin');
      const r = await albedo.tx({ xdr, pubkey, network: session.network === 'mainnet' ? 'public' : 'testnet', submit: false })
        .catch(() => { throw new Friendly('You did not sign the request, so you are not signed in.'); });
      return r.signed_envelope_xdr;
    } };
  },
  async test({ passphrase }) {
    const w = (await import('/testwallet.js')).open();
    return { address: w.address, sign: async (xdr) => w.sign(xdr, passphrase) };
  },
};
const tap = (button, text) => new Promise((done) => {
  status($('signin-status'), text); button.hidden = false; button.focus();
  button.onclick = () => { button.hidden = true; done(); };
});

let attempt = 0;
async function signIn(kind) {
  const mine = ++attempt, buttons = document.querySelectorAll('[data-wallet]');
  $('albedo-sign').hidden = true;
  if (kind !== 'albedo') buttons.forEach((b) => { b.disabled = true; }); // an abandoned pop-up never reports back, so Albedo must stay retryable
  status($('signin-status'), { test: 'Setting up a test wallet…', freighter: 'Waiting for Varial…', albedo: 'Waiting for Albedo. No window? Allow pop-ups for this site, then choose Albedo again.' }[kind], 'spin');
  try {
    const passphrase = session.network === 'mainnet' ? 'Public Global Stellar Network ; September 2015' : 'Test SDF Network ; September 2015';
    const wallet = await wallets[kind]({ passphrase });
    if (mine !== attempt) return;
    const { xdr } = await api('/api/auth/challenge', { account: wallet.address });
    if (mine !== attempt) return;
    const signed = await wallet.sign(xdr);
    if (mine !== attempt) return;
    const { account } = await api('/api/auth/verify', { xdr: signed });
    if (mine !== attempt) return;
    session.account = account;
    if (kind === 'test' && (await loadBalance()) === null) await fund($('signin-status'));
    status($('signin-status'));
    await enter();
  } catch (e) { if (mine === attempt) status($('signin-status'), explain(e), 'err'); }
  finally { if (mine === attempt) buttons.forEach((b) => { b.disabled = false; }); }
}

/* ---------- account ---------- */

async function loadBalance() {
  const r = await fetch(`${session.horizon}/accounts/${session.account}`, { cache: 'no-store' });
  if (r.status === 404) return (balance = null);
  if (!r.ok) throw new Error('horizon');
  return (balance = toStroops((await r.json()).balances.find((b) => b.asset_type === 'native').balance));
}
async function fund(el) {
  status(el, 'Getting test XLM…', 'spin');
  const r = await fetch(`https://friendbot.stellar.org/?addr=${session.account}`);
  if (!r.ok && (await loadBalance()) === null) throw new Friendly('The test XLM service is busy. Try again in a minute.');
  await loadBalance();
  status(el);
}
async function enter() {
  let known = true;
  try { await loadBalance(); } catch { known = false; } // the server checks again, so carry on without it
  $('account').textContent = `${session.account.slice(0, 6)}…${session.account.slice(-6)}`;
  $('account').title = session.account;
  $('balance').textContent = known && balance !== null ? `${fmt(balance)} XLM. Only you see this.` : '';
  $('fund').hidden = !(known && balance === null);
  $('fund-go').hidden = session.network === 'mainnet';
  $('make').hidden = !$('fund').hidden;
  $('done').hidden = true;
  if (known && balance !== null) {
    const best = PRESETS.filter((p) => toStroops(p) <= balance).pop();
    if (best && (parseAmount($('amount').value) ?? 0n) > balance) $('amount').value = best;
  }
  drawChips(known); drawHistory(); show('signedin');
  recheckPending(session.account);
}
function signedOut(message) {
  session.account = null; balance = null;
  job++; $('go').disabled = false; status($('make-status')); // a proof still running no longer owns the form
  show('signin'); status($('signin-status'), message || '', message ? 'err' : '');
}

/* ---------- make a proof ---------- */

// The button repeats the amount as we understood it, because it cannot be changed once it is on-chain.
function drawChips(known = true) {
  const typed = parseAmount($('amount').value);
  $('go').textContent = typed ? `Prove at least ${fmt(typed)} XLM` : 'Make proof';
  $('chips').replaceChildren(...PRESETS.map((p) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: Number(p).toLocaleString('en-US') });
    b.setAttribute('aria-pressed', String(typed === toStroops(p)));
    b.disabled = known && balance !== null && toStroops(p) > balance;
    b.onclick = () => { $('amount').value = p; drawChips(known); status($('make-status')); };
    return b;
  }));
}
$('amount').oninput = () => drawChips();

let job = 0; // only the latest submit may touch the form
$('make').onsubmit = async (e) => {
  e.preventDefault();
  const el = $('make-status'), t = parseAmount($('amount').value);
  if (!t) return status(el, MESSAGES.invalid_threshold, 'err');
  const mine = ++job, account = session.account, current = () => mine === job && session.account === account;
  const redraw = () => { if (session.account === account) drawHistory(); }; // the list belongs to the wallet, not to this submit
  $('go').disabled = true;
  status(el, 'Making your proof and checking it on Stellar. This usually takes about 10 seconds.', 'spin');
  try {
    const j = await api('/api/proofs', { account, threshold: fmt(t).replace(/,/g, ''), note: $('note').value });
    if (!j.verified && !j.pending) return current() && status(el, `This wallet holds less than ${fmt(t)} XLM. Choose a smaller amount.`, 'err');
    remember(account, { id: j.id, threshold: j.threshold, note: j.note, at: Date.now(), pending: j.pending }); // before waiting: a closed tab must not lose the link
    redraw();
    if (j.pending) {
      if (current()) status(el, 'Stellar is slow right now. Still waiting for confirmation.', 'spin');
      await confirmed(account, j);
      redraw();
    }
    if (!current()) return;
    status(el);
    const url = `${location.origin}${j.url}`;
    $('done-title').textContent = `Held at least ${fmt(j.threshold)} XLM`;
    Object.assign($('done-link'), { href: url, textContent: url });
    $('done-tx').href = `https://stellar.expert/explorer/${session.network === 'mainnet' ? 'public' : 'testnet'}/tx/${j.txHash}`;
    wireShare($('done-share'), () => url);
    $('make').hidden = true; $('done').hidden = false; $('done').focus();
  } catch (err) {
    if (!current()) return;
    if (err.code === 'account_changed') { session = await api('/api/session').catch(() => session); if (session.account) await enter(); else return signedOut(err.message); }
    if (err.code === 'sign_in_required') return signedOut(err.message);
    status(el, explain(err), 'err');
  } finally { if (mine === job) $('go').disabled = false; }
};
// The server ran out of time but the transaction may still land: watch for it instead of sending another.
async function confirmed(account, j) {
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    if (await isOnChain(j.id)) return settle(account, j.id);
  }
  throw new Friendly('Stellar did not confirm this proof. Reload this page in a few minutes: the list below will show whether it went through.');
}
$('again').onclick = () => { $('done').hidden = true; $('make').hidden = false; $('note').value = ''; $('amount').focus(); };

/* ---------- history: this browser only, so our server never links an account to its proofs ---------- */

const historyKey = (account = session.account) => `pm:proofs:${account}`;
const history = (account) => { try { const h = JSON.parse(localStorage.getItem(historyKey(account))); return Array.isArray(h) ? h.filter((p) => p?.id) : []; } catch { return []; } };
const save = (account, items) => { try { localStorage.setItem(historyKey(account), JSON.stringify(items.slice(0, 100))); } catch { /* storage blocked: the link is still on screen */ } };
const remember = (account, p) => save(account, [p, ...history(account)]);
const settle = (account, id) => save(account, history(account).map((p) => (p.id === id ? { ...p, pending: undefined } : p)));
// true, false (Stellar has no such proof) or null (could not find out, which is not a no)
const isOnChain = (id) => fetch(`/api/proof/${id}`).then((r) => (r.ok ? true : r.status === 404 ? false : null), () => null);
const checked = new Map(); // id -> the last answer in this page load
const GIVE_UP_MS = 5 * 60_000; // a transaction is valid for 30 s, so by then it will never land
async function recheckPending(account) {
  for (const p of history(account).filter((x) => x.pending)) {
    const found = await isOnChain(p.id); checked.set(p.id, found);
    if (found) settle(account, p.id);
  }
  if (session.account === account) drawHistory();
}
// Only a real "no" may say so: a wrong one makes people pay for the same proof again.
const waiting = (p) => (Date.now() - p.at < GIVE_UP_MS ? 'Waiting for Stellar'
  : { undefined: 'Checking…', null: 'Could not check. Reload this page to try again.' }[checked.get(p.id)] ?? 'Not confirmed. Make a new proof.');
function drawHistory() {
  const items = history();
  $('history').hidden = !items.length;
  $('proofs').replaceChildren(...items.map((p) => {
    const li = document.createElement('li'), left = document.createElement('span'), meta = document.createElement('small');
    const text = `At least ${fmt(p.threshold)} XLM`; // no link until it works: a dead link would make the holder look dishonest
    left.append(p.pending ? text : Object.assign(document.createElement('a'), { href: `/v/${p.id}`, textContent: text }));
    if (p.note) left.append(` for ${p.note}`);
    meta.textContent = p.pending ? waiting(p) : new Date(p.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    li.append(left, meta);
    return li;
  }));
}
$('forget').onclick = () => {
  if (!confirm('Clear this list? Your links keep working, but you will need your own copy of them.')) return;
  try { localStorage.removeItem(historyKey()); } catch { /* nothing stored */ }
  drawHistory();
};

/* ---------- start ---------- */

document.querySelectorAll('[data-wallet]').forEach((b) => { b.onclick = () => signIn(b.dataset.wallet); });
$('signout').onclick = async () => {
  try { await api('/api/auth/logout', {}); signedOut(); } catch (e) { alert(`You are still signed in. ${explain(e)}`); }
};
$('fund-go').onclick = async () => {
  $('fund-go').disabled = true;
  try { await fund($('fund-status')); await enter(); } catch (e) { status($('fund-status'), explain(e), 'err'); }
  $('fund-go').disabled = false;
};
(async () => {
  try {
    session = await api('/api/session');
    document.querySelector('[data-wallet=test]').hidden = session.network === 'mainnet';
    if (session.account) await enter(); else show('signin');
  } catch (e) { $('loading').className = 'status err'; $('loading').textContent = `${explain(e)} Then reload this page.`; }
})();
