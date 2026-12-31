// The payment page. Keeps itself up to date, so the worker sees it turn green.
import { dealView, left, SETTLE, short, span, STATE } from '../app/view.js';
import { fmt } from '../app/amount.js';
import { $, api, ask, explain, explainSigning, forget, Friendly, funded, mine, say, solo, wallet } from './wallets.js';
import { copy, wireShare } from './share.js';

const root = $('deal'), { code, worker, amount, period, note } = root.dataset, xlm = `${fmt(amount)} XLM`;
const terms = { worker, amount, period: Number(period), note }, url = location.origin + location.pathname;
const when = (s) => new Date(s * 1000).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const device = () => Math.floor(Date.now() / 1000);
let deal = JSON.parse(root.dataset.deal), readAt = Number(root.dataset.now), skew = readAt - Math.floor(performance.timeOrigin / 1000);
let shown, at, view, busy = false, pending = null, seen = null, timer;
const status = () => deal?.status ?? null, STEP = { locked: 1, objected: 2, paid: 3, returned: 3 }, opened = device();
const now = () => device() + skew; // the server's clock, not this device's

function me() {
  const a = mine(), roles = { worker: a.includes(worker), client: !!deal && a.includes(deal.client), solo: solo(worker) };
  return roles.worker || roles.client ? roles : a.length ? { stranger: true } : null;
}
const buttons = () => root.querySelectorAll('[data-act]').forEach((b) => { b.disabled = busy || !!pending; });
function draw() {
  const v = dealView({ terms, deal, now: now(), readAt, me: me(), when });
  // The countdown ticks on its own; anything else that changed redraws, keeping the reader's place.
  const same = v.html.replace(/(data-due="\d+">)[^<]*/g, '$1');
  if (same !== shown) {
    const held = document.activeElement, inside = root.contains(held), key = inside && (['act', 'copy', 'share', 'remind'].filter((k) => k in held.dataset).map((k) => `[data-${k}${held.dataset[k] ? `="${held.dataset[k]}"` : ''}]`)[0] ?? (held.tagName === 'SUMMARY' && 'summary')), opened = root.querySelector('details')?.open;
    shown = same; root.innerHTML = v.html; document.title = `${v.stale ? 'Unconfirmed: ' : ''}${v.title} · ProofMatch`; document.body.className = v.body;
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).getPropertyValue('--page').trim() || '#14213d';
    if (opened) root.querySelector('details').open = true;
    root.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => act(b.dataset.act); });
    root.querySelectorAll('[data-share]').forEach((b) => wireShare(b, () => url));
    root.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copy(b, b.dataset.copy === 'worker' ? `You froze ${xlm} for “${note}”. What needs fixing? When you’re happy, you can pay here: ${url}` : `I’ve frozen ${xlm} for “${note}”. Let’s agree what needs fixing. You can see it here: ${url}`); });
    root.querySelectorAll('[data-remind]').forEach((b) => { b.onclick = remind; });
    buttons();
    if (inside) ((key && root.querySelector(key)) || root.querySelector('h1')).focus({ preventScroll: true });
    // One short sentence, not the whole page. A question about the old state is closed first: it no longer applies, and it would hide the news.
    const first = root.querySelector('.says')?.textContent, looks = `${v.body}|${first?.replace(/\d.*/, '')}`;
    if (at && at !== v.at) { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); $('live').textContent = `${STATE[v.at]}. ${root.querySelector('h1').textContent}`; } else if (view && view !== looks) $('live').textContent = first;
    at = v.at; view = looks;
  }
  root.querySelectorAll('[data-due]').forEach((e) => { const t = left(e.dataset.due - now()); if (e.textContent !== t) e.textContent = t; });
}
// Survives a reload: something signed may still land, and the page must not offer to send it again.
const KEY = `pm:sent:${code}`;
const keep = (p) => { try { if (p) sessionStorage.setItem(KEY, JSON.stringify(p)); else sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } };
const hold = (p) => { pending = p; keep(p); };
const SLOW = 'Stellar is slow right now. This page updates by itself when it goes through. Don’t send it again.';
async function refresh() {
  const asked = device(), r = await api(`/api/deal/${code}`);
  // An older answer that arrived late, or a node that is behind. The contract never goes back a step, so neither does the page.
  if (r.now < readAt || (STEP[r.deal?.status] ?? 0) < (STEP[status()] ?? 0)) return;
  deal = r.deal; readAt = r.now; skew = r.now - asked;
  if (seen && status() !== seen.before) seen.go({ result: 'done' });
  if (pending && status() !== pending.before) { hold(null); say(); }
  else if (pending && r.now > pending.until) { hold(null); say('It didn’t go through, and nothing moved. You can try again.', 'err'); }
  draw(); buttons();
}
async function watch() {
  clearTimeout(timer);
  if (!document.hidden) await refresh().catch(() => {}); // the page itself says when it is out of date
  const wait = deal?.status === 'locked' ? deal.due + SETTLE - now() : 0, soon = wait > 0 ? wait * 1000 + 500 : Infinity; // look again as soon as the deadline is settled
  const eager = pending || at === 'checking' || (!deal && device() - opened < 600); // a page left open all day need not ask as often
  clearTimeout(timer); // two looks can overlap: keep one timer, not one each
  timer = setTimeout(watch, Math.min(eager ? 4_000 : 15_000, soon));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) watch(); });

function remind() {
  const t = (s) => new Date(s * 1000).toISOString().replace(/[-:]|\.\d+/g, ''), text = (s) => s.replace(/[\\,;]/g, '\\$&');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ProofMatch//EN', 'BEGIN:VEVENT', `UID:${code.slice(-24)}@proofmatch`, `DTSTAMP:${t(now())}`, `DTSTART:${t(deal.due)}`, `SUMMARY:${text(`Collect ${xlm} for ${note}`)}`, `DESCRIPTION:${url}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Collect your pay', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: 'collect-your-pay.ics' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const SURE = {
  lock: () => ({ title: `Lock ${xlm}?`, yes: `Lock ${xlm}`, list: ['You can’t cancel or take it back yourself.', `The worker can collect it ${span(terms.period)} from now, or sooner if you pay.`, 'If you’re unhappy, you can freeze it before then. Freezing doesn’t refund you: only the worker can send it back.', 'If neither of you gives way, it stays locked for good.'] }),
  release: () => ({ title: `Pay ${xlm} now?`, yes: 'Pay the worker', list: ['The worker gets it straight away.', 'This is final.'] }),
  object: () => ({ title: 'Freeze this payment?', yes: 'Freeze payment', list: ['This does not refund you. Only the worker can send the money back.', 'The worker can’t collect it until you pay.', 'You can’t undo a freeze, except by paying.', 'Try asking the worker to fix it first.'] }),
  give_back: () => ({ title: `Give ${xlm} back?`, yes: 'Give it back', list: ['It goes to the client’s wallet, not yours.', 'This is final.'] }),
};
async function sure(action) {
  if (!SURE[action]) return true;
  const { title, yes, list } = SURE[action]();
  $('sure-t').textContent = title; $('sure-yes').textContent = yes;
  $('sure-list').replaceChildren(...list.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  return !!(await ask($('sure'), [$('sure-yes')]));
}
const RAW = `Your wallet may show only the fee. If it shows ${amount}, that means ${xlm}.`; explainSigning(RAW);
const NEEDS = { release: () => [deal.client, 'locked the money'], object: () => [deal.client, 'locked the money'], give_back: () => [worker, 'gets paid'] };
const record = (text, hash) => { say(`${text} `); if (hash) $('status').append(Object.assign(document.createElement('a'), { href: `https://stellar.expert/explorer/testnet/tx/${hash}`, target: '_blank', rel: 'noopener', textContent: 'See it on the public record' })); };

async function act(action) {
  if (busy || pending || !(await sure(action)) || busy || pending) return;
  busy = true; buttons();
  const bolt = root.querySelector('.bolt');
  try {
    if (action === 'identify') {
      forget(); await wallet(deal ? 'client' : 'worker', 'So we can show you what you can do here. Connecting moves nothing.'); say(); draw();
    } else {
      const w = await wallet(action === 'give_back' ? 'worker' : 'client', action === 'lock' ? `The money comes from this wallet. ${RAW}` : RAW), before = status();
      const [needed, role] = NEEDS[action]?.() ?? [];
      if (needed && w.address !== needed) { forget(); throw new Friendly(`This isn’t the wallet that ${role}. Switch to ${short(needed)} and try again. Nothing was sent.`); }
      say('Preparing…', 'spin');
      const { xdr } = await funded(w.address, () => api('/api/tx', { action, account: w.address, code }));
      const until = now() + 330; // valid for 300 s from when the server built it
      say(`Waiting for your approval… ${RAW}`, 'spin');
      const signed = await w.sign(xdr);
      if (action === 'cheat') bolt.classList.add('rattle'); else keep({ before, until });
      say(action === 'cheat' ? 'Trying to take the money…' : 'Waiting for Stellar to confirm. This takes about 5 seconds.', 'spin');
      // Signed and on its way. Whichever answers first wins: the server following it, or our own look at the payment.
      const landed = new Promise((go) => { seen = action === 'cheat' ? null : { before, go }; });
      const sent = api('/api/submit', { xdr: signed }).catch((e) => { if (typeof e.code === 'string' && e.code !== 'internal') throw e; return { result: 'pending' }; }); // no answer is not a no
      const r = await Promise.race([sent, landed]);
      if (action === 'cheat') record(r.result === 'refused' ? 'Refused. The money didn’t move.' : 'Stellar is slow and hasn’t answered yet.', r.hash);
      else if (r.result === 'pending') { hold({ before, until }); say(SLOW, 'spin'); }
      else if (r.result === 'refused') { keep(null); say('Stellar refused this, so nothing moved. The payment may have just changed: check above, then try again.', 'err'); }
      else { say(); await refresh().catch(() => {}); if (status() !== before) keep(null); else { hold({ before, until }); say('Done. Waiting for the page to catch up…', 'spin'); } scrollTo({ top: 0 }); }
    }
  } catch (e) {
    keep(null); // every way here is a clear no: nothing signed, or not accepted
    if (!['internal', 'busy', 'rate_limited'].includes(e.code)) forget(); // let them choose another wallet next time
    say(explain(e), e.message ? 'err' : '');
  }
  root.querySelector('.bolt')?.classList.remove('rattle');
  busy = false; seen = null; buttons();
  if (!root.contains(document.activeElement)) (root.querySelector(`[data-act="${action}"]:enabled`) ?? root.querySelector('h1')).focus({ preventScroll: true }); // a disabled button drops the keyboard
  watch();
}
try { const p = JSON.parse(sessionStorage.getItem(KEY)); if (p && p.before === status() && p.until > now()) { pending = p; say(SLOW, 'spin'); } else keep(null); } catch { /* nothing kept */ }
draw(); setInterval(draw, 1000); timer = setTimeout(watch, 4_000); // the page arrived with fresh state
