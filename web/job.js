// The job page. Keeps itself up to date, so the worker sees the light change.
import { jobView, left, SETTLE, short, span, total } from '../app/view.js';
import { fmt } from '../app/amount.js';
import { $, api, ask, explain, explainSigning, forget, Friendly, funded, mine, say, solo, wallet } from './wallets.js';
import { copy, wireShare } from './share.js';

const root = $('job'), { code, worker, amount, note } = root.dataset, xlm = `${fmt(amount)} XLM`;
const terms = { worker, amount, steps: Number(root.dataset.steps), period: Number(root.dataset.period), note }, url = location.origin + location.pathname;
const when = (s) => new Date(s * 1000).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const device = () => Math.floor(Date.now() / 1000);
let job = JSON.parse(root.dataset.job), ledger = Number(root.dataset.ledger), readAt = Number(root.dataset.now), skew = readAt - Math.floor(performance.timeOrigin / 1000);
let shown, at, view, key0, busy = false, pending = null, seen = null, timer;
const opened = device();
const now = () => device() + skew; // the server's clock, not this device's

let as = 'worker'; // someone trying it alone holds both wallets, and looks through one pair of eyes at a time
function me() {
  const a = mine(), roles = { worker: a.includes(worker), client: !!job && a.includes(job.client), solo: solo(worker) };
  if (roles.worker && roles.client) return { [as]: true, both: as };
  return roles.worker || roles.client ? roles : a.length ? { stranger: true } : null;
}
const buttons = () => root.querySelectorAll('[data-act]').forEach((b) => { b.disabled = busy || !!pending; });
function draw() {
  const v = jobView({ terms, job, now: now(), readAt, me: me(), when });
  // The countdown ticks on its own; anything else that changed redraws, keeping the reader's place.
  const same = v.html.replace(/(data-due="\d+">)[^<]*/g, '$1');
  if (same !== shown) {
    const held = document.activeElement, inside = root.contains(held), key = inside && (['act', 'copy', 'share', 'remind'].filter((k) => k in held.dataset).map((k) => `[data-${k}${held.dataset[k] ? `="${held.dataset[k]}"` : ''}]`)[0] ?? (held.tagName === 'SUMMARY' && 'summary')), opened = root.querySelector('details')?.open;
    shown = same; root.innerHTML = v.html; document.title = `${v.stale ? 'Unconfirmed: ' : ''}${v.title} · ProofMatch`; document.body.className = v.body;
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).getPropertyValue('--page').trim() || '#14213d';
    if (opened) root.querySelector('details').open = true;
    root.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => act(b.dataset.act); });
    root.querySelectorAll('[data-as]').forEach((b) => { b.onclick = () => { as = b.dataset.as; draw(); root.querySelector('h1').focus({ preventScroll: true }); }; });
    root.querySelectorAll('[data-share]').forEach((b) => wireShare(b, () => url));
    root.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copy(b, b.dataset.copy === 'client' ? `You objected to a step of “${note}”. What needs fixing? Once you’re happy you can pay it here: ${url}` : `I’ve objected to a step of “${note}”. Let’s agree what needs fixing: ${url}`); });
    buttons();
    if (inside) ((key && root.querySelector(key)) || root.querySelector('h1')).focus({ preventScroll: true });
    // One short sentence, not the whole page. A question about the old state is closed first: it no longer applies, and it would hide the news.
    const first = root.querySelector('.says')?.textContent, looks = `${v.body}|${first?.replace(/\d.*/, '')}`;
    if (key0 && key0 !== v.key) { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); $('live').textContent = root.querySelector('h1').textContent; } else if (view && view !== looks) $('live').textContent = first;
    key0 = v.key;
    at = v.at; view = looks;
  }
  root.querySelectorAll('[data-due]').forEach((e) => { const t = left(e.dataset.due - now()); if (e.textContent !== t) e.textContent = t; });
}
// Survives a reload: something signed may still land, and the page must not offer to send it again.
const KEY = `pm:sent:${code}`;
const keep = (p) => { try { if (p) sessionStorage.setItem(KEY, JSON.stringify(p)); else sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } };
const hold = (p) => { pending = p; keep(p); };
const SLOW = 'Stellar is slow right now. This page updates by itself when it goes through. Don’t send it again.';
// Has this press done its work? Both sides act on one job, so a change alone proves nothing.
const beat = (j) => j.done * 2 + (j.stage === 'working' ? 0 : 1);
const landed = ({ action, before: b }) => !!job && {
  start: () => true, deliver: () => beat(job) >= beat(b) + (b.stage === 'working' ? 1 : 2), approve: () => job.done > b.done, settle: () => job.done > b.done, object: () => job.done > b.done || job.stage === 'disputed',
  stop: () => job.flow === 'stopped', resume: () => job.flow === 'going', give_back: () => job.flow === 'over', claim: () => `${job.owedWorker}|${job.owedClient}` !== `${b.owedWorker}|${b.owedClient}`,
}[action]();
async function refresh() {
  const asked = device(), r = await api(`/api/job/${code}`);
  // An older answer that arrived late, or a node that is behind. The ledger number only grows, so the page never goes back.
  if (r.now < readAt || r.ledger < ledger) return;
  job = r.job; ledger = r.ledger; readAt = r.now; skew = r.now - asked;
  if (seen && landed(seen)) seen.go({ result: 'done' });
  if (pending && landed(pending)) { hold(null); say(); }
  else if (pending && r.now > pending.until) { hold(null); say('It didn’t go through, and nothing moved. You can try again.', 'err'); }
  draw(); buttons();
}
async function watch() {
  clearTimeout(timer);
  if (!document.hidden) await refresh().catch(() => {}); // the page itself says when it is out of date
  const wait = job?.by ? job.by + SETTLE - now() : 0, soon = wait > 0 ? wait * 1000 + 500 : Infinity; // look again as soon as the deadline is settled
  const eager = pending || (wait > 0 && wait <= SETTLE) || (!job && device() - opened < 600); // a page left open all day need not ask as often
  clearTimeout(timer); // two looks can overlap: keep one timer, not one each
  timer = setTimeout(watch, Math.min(eager ? 4_000 : 15_000, soon));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) watch(); });

const days = span(terms.period), one = terms.steps === 1;
const SURE = {
  start: () => ({ title: `Start with ${xlm}?`, yes: `Start with ${xlm}`, list: [`${xlm} leaves your wallet now and is held for step 1.`, ...(one ? [] : [`You also allow later steps to fund themselves, one at a time as work is handed over: ${terms.steps} steps, ${fmt(total(terms))} XLM at the very most.`]), `You have ${days} to answer each time. Silence pays that step${one ? '' : ', and nothing new is funded until you’re back'}.`, `If you object and can’t agree within ${days}, the step is split in half.`, 'You can stop at any time.'] }),
  approve: () => ({ title: `Pay ${xlm} for this step?`, yes: 'Approve and pay', list: ['The worker gets it straight away. This is final.', ...(job.flow === 'going' ? [] : ['Nothing else leaves your wallet. You can carry on with the job afterwards.'])] }),
  object: () => ({ title: 'Not happy with this step?', yes: 'Object', list: [`The step goes on hold and nothing new is funded.`, `You have ${days} to agree with the worker. You can still pay in full.`, `If nothing is agreed, you each get half: ${fmt(BigInt(amount) / 2n)} XLM.`, 'Try asking them to fix it first.'] }),
  stop: () => ({ title: 'Stop the job?', yes: 'Stop the job', list: ['No more steps are funded.', `The worker still has ${days} to hand over a step that’s already funded, and you can approve it or object as usual. If they don’t, that money comes back to you.`, 'You can carry on again later.'] }),
  resume: () => ({ title: 'Carry on with the job?', yes: 'Carry on', list: [`Later steps fund themselves again, ${xlm} at a time, never past the ${fmt(total(terms))} XLM total.`, ...(job.funded < terms.steps && job.funded - job.done < (job.stage === 'review' ? 2 : 1) ? [`${xlm} leaves your wallet now for the next step.`] : [])] }),
  give_back: () => ({ title: 'Leave the job?', yes: 'Return it and leave', list: [`${fmt(BigInt(amount) * BigInt(job.funded - job.done))} XLM held here goes back to the client, including any step waiting for an answer.`, 'What you’ve already been paid is yours.', 'This is final.'] }),
};
async function sure(action) {
  if (!SURE[action]) return true;
  const { title, yes, list } = SURE[action]();
  $('sure-t').textContent = title; $('sure-yes').textContent = yes;
  $('sure-list').replaceChildren(...list.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  return !!(await ask($('sure'), [$('sure-yes')]));
}
const RAW = `Your wallet may show only the fee. If it shows ${amount}, that means ${xlm}.`; explainSigning(RAW);
const WORKERS = ['deliver', 'give_back'], CLIENTS = ['start', 'approve', 'object', 'stop', 'resume'];
const needs = (a) => (WORKERS.includes(a) ? [worker, 'gets paid'] : job && CLIENTS.includes(a) ? [job.client, 'started the job'] : []);

async function act(action) {
  if (busy || pending || !(await sure(action)) || busy || pending) return;
  busy = true; buttons();
  try {
    if (action === 'identify') {
      forget(); await wallet(job ? 'client' : 'worker', 'So we can show you what you can do here. Connecting moves nothing.'); say(); draw();
    } else {
      const w = await wallet(WORKERS.includes(action) || (!CLIENTS.includes(action) && me()?.worker) ? 'worker' : 'client', action === 'start' ? `The money comes from this wallet. ${RAW}` : RAW), before = job, step = job ? job.done + 1 : 1;
      const [needed, role] = needs(action);
      if (needed && w.address !== needed) { forget(); throw new Friendly(`This isn’t the wallet that ${role}. Switch to ${short(needed)} and try again. Nothing was sent.`); }
      say('Preparing…', 'spin');
      const { xdr } = await funded(w.address, () => api('/api/tx', { action, account: w.address, code, step }));
      const until = now() + 330; // valid for 300 s from when the server built it
      say(`Waiting for your approval… ${RAW}`, 'spin');
      const signed = await w.sign(xdr);
      keep({ action, before, until });
      say('Waiting for Stellar to confirm. This takes about 5 seconds.', 'spin');
      // Signed and on its way. Whichever answers first wins: the server following it, or our own look at the job.
      const heard = new Promise((go) => { seen = { action, before, go }; });
      const sent = api('/api/submit', { xdr: signed }).catch((e) => { if (typeof e.code === 'string' && e.code !== 'internal') throw e; return { result: 'pending' }; }); // no answer is not a no
      const r = await Promise.race([sent, heard]);
      if (r.result === 'pending') { hold({ action, before, until }); say(SLOW, 'spin'); }
      else if (r.result === 'refused') { keep(null); say('Stellar refused this, so nothing moved. The job may have just changed: check above, then try again.', 'err'); }
      else { say(); await refresh().catch(() => {}); if (landed({ action, before })) keep(null); else { hold({ action, before, until }); say('Done. Waiting for the page to catch up…', 'spin'); } scrollTo({ top: 0 }); }
    }
  } catch (e) {
    keep(null); // every way here is a clear no: nothing signed, or not accepted
    if (!['internal', 'busy', 'rate_limited'].includes(e.code)) forget(); // let them choose another wallet next time
    say(explain(e), e.message ? 'err' : '');
  }
  busy = false; seen = null; buttons();
  if (!root.contains(document.activeElement)) (root.querySelector(`[data-act="${action}"]:enabled`) ?? root.querySelector('h1')).focus({ preventScroll: true }); // a disabled button drops the keyboard
  watch();
}
try { const p = JSON.parse(sessionStorage.getItem(KEY)); if (p?.action && p.until > now() && !landed(p)) { pending = p; say(SLOW, 'spin'); } else keep(null); } catch { /* nothing kept */ }
draw(); setInterval(draw, 1000); timer = setTimeout(watch, 4_000); // the page arrived with fresh state
