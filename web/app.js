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
    if (!(await freighter.isConnected()).isConnected) throw new Friendly('Freighter was not found. Install it from freighter.app and reload, or use Albedo.');
    const { address, error } = await freighter.requestAccess();
    if (error || !address) throw new Friendly('Freighter did not share an account. Unlock it and approve the request.');
    const net = await freighter.getNetwork();
    if (net.networkPassphrase !== passphrase) throw new Friendly(`Freighter is on another network. Switch it to ${session.network} and try again.`);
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
  status($('signin-status'), { test: 'Setting up a test wallet…', freighter: 'Waiting for Freighter…', albedo: 'Waiting for Albedo. No window? Allow pop-ups for this site, then choose Albedo again.' }[kind], 'spin');
  try {
    const passphrase = session.network === 'mainnet' ? 'Public Global Stellar Network ; September 2015' : 'Test SDF Network ; September 2015';
    const wallet = await wallets[kind]({ passphrase });
    if (mine !== attempt) return;
    const { xdr } = await api('/api/auth/challenge', { account: wallet.address });
    const signed = await wallet.sign(xdr);
    if (mine !== attempt) return;
    session.account = (await api('/api/auth/verify', { xdr: signed })).account;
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
}
function signedOut(message) {
  session.account = null; balance = null;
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

$('make').onsubmit = async (e) => {
  e.preventDefault();
  const el = $('make-status'), t = parseAmount($('amount').value);
  if (!t) return status(el, MESSAGES.invalid_threshold, 'err');
  $('go').disabled = true;
  status(el, 'Making your proof and checking it on Stellar. This usually takes about 10 seconds.', 'spin');
  try {
    const j = await api('/api/proofs', { threshold: fmt(t).replace(/,/g, ''), note: $('note').value });
    if (!j.verified && !j.pending) return status(el, `This wallet holds less than ${fmt(t)} XLM. Choose a smaller amount.`, 'err');
    remember({ id: j.id, threshold: j.threshold, note: j.note, at: Date.now() }); // before waiting: a closed tab must not lose the link
    if (j.pending) { status(el, 'Stellar is slow right now. Still waiting for confirmation.', 'spin'); await confirmed(j); }
    status(el);
    const url = `${location.origin}${j.url}`;
    $('done-title').textContent = `Held at least ${fmt(j.threshold)} XLM`;
    Object.assign($('done-link'), { href: url, textContent: url });
    $('done-tx').href = `https://stellar.expert/explorer/${session.network === 'mainnet' ? 'public' : 'testnet'}/tx/${j.txHash}`;
    wireShare($('done-share'), () => url);
    $('make').hidden = true; $('done').hidden = false; $('done').focus();
    drawHistory();
  } catch (err) {
    if (err.code === 'sign_in_required') return signedOut(err.message);
    status(el, explain(err), 'err');
  } finally { $('go').disabled = false; }
};
// The server ran out of time but the transaction may still land: watch for it instead of sending another.
async function confirmed(j) {
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    if (await fetch(`/api/proof/${j.id}`).then((r) => r.ok, () => false)) return;
  }
  drawHistory();
  throw new Friendly('Stellar did not confirm this proof. Check the newest link in the list below in a few minutes. If it does not open, make a new proof.');
}
$('again').onclick = () => { $('done').hidden = true; $('make').hidden = false; $('note').value = ''; $('amount').focus(); };

/* ---------- history: this browser only, so our server never links an account to its proofs ---------- */

const historyKey = () => `pm:proofs:${session.account}`;
const history = () => { try { const h = JSON.parse(localStorage.getItem(historyKey())); return Array.isArray(h) ? h : []; } catch { return []; } };
const remember = (p) => { try { localStorage.setItem(historyKey(), JSON.stringify([p, ...history()].slice(0, 100))); } catch { /* storage blocked: the link is still on screen */ } };
function drawHistory() {
  const items = history();
  $('history').hidden = !items.length;
  $('proofs').replaceChildren(...items.map((p) => {
    const li = document.createElement('li'), left = document.createElement('span'), meta = document.createElement('small');
    left.append(Object.assign(document.createElement('a'), { href: `/v/${p.id}`, textContent: `At least ${fmt(p.threshold)} XLM` }));
    if (p.note) left.append(` for ${p.note}`);
    meta.textContent = new Date(p.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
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
