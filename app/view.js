// What a payment looks like. Rendered on the server for the first paint and link previews, then by the browser as it changes.
// Order on every screen: status and amount, what it means for the person looking, one main action, details.
// Every dynamic value goes through esc().
import { fmt } from './amount.js';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
export const span = (s) => (s < 3600 ? plural(Math.round(s / 60), 'minute') : s < 86_400 ? plural(Math.round(s / 3600), 'hour') : plural(Math.round(s / 86_400), 'day'));
export function left(s) {
  if (s <= 0) return 'No time left';
  const d = Math.floor(s / 86_400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  return `${d ? `${plural(d, 'day')}${h ? ` ${plural(h, 'hour')}` : ''}` : h ? `${plural(h, 'hour')}${m ? ` ${plural(m, 'minute')}` : ''}` : m ? plural(m, 'minute') : 'Less than a minute'} left`;
}
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-6)}`;
// 'ready' claims the client did not freeze it, so it needs a look at the chain from after the deadline, not just a clock.
// SETTLE: a freeze sent in the last second takes a few more to show up.
export const SETTLE = 15;
export const phase = (deal, now, readAt = now) => (!deal ? 'waiting' : deal.status !== 'locked' || now < deal.due ? deal.status : readAt >= deal.due + SETTLE ? 'ready' : 'checking');
export const STATE = { waiting: 'Not locked yet', locked: 'Locked', ready: 'Ready to collect', checking: 'Deadline passed', objected: 'Frozen', paid: 'Paid', returned: 'Returned' };
export const bolt = (shut) => `<div class="bolt${shut ? ' shut' : ''}" aria-hidden="true"><i class="rod"></i><i class="rail a"></i><i class="rail keep"></i></div>`;
export const amount = (a) => { const t = fmt(a); return `<span class="amt${t.length > 12 ? ' l' : t.length > 6 ? ' m' : ''}">${t} <small>XLM</small></span>`; };

const main = (act, text) => `<button type="button" class="btn" data-act="${act}">${text}</button>`;
const alt = (act, text) => `<button type="button" class="btn alt" data-act="${act}">${text}</button>`;
const link = (act, text) => `<button type="button" class="link" data-act="${act}">${text}</button>`;
const share = (text) => `<button type="button" class="btn" data-share>${text}</button>`;

/** me: { worker, client, solo, stranger } once we know which wallet is looking, otherwise null. readAt: when the chain last answered. when: seconds -> text. */
export function dealView({ terms, deal, now, readAt = now, me = null, when }) {
  const at = phase(deal, now, readAt), stale = now - readAt > 45, xlm = `${fmt(terms.amount)} XLM`, due = deal && esc(when(deal.due)), days = esc(span(terms.period));
  const worker = !!me?.worker, client = !!me?.client, timer = deal ? `<span class="left" data-due="${deal.due}">${left(deal.due - now)}</span>` : '';
  const who = link('identify', worker || client ? 'Use a different wallet' : 'Is this your payment? Connect your wallet');
  let what, says, acts = '';
  if (at === 'waiting') {
    if (worker) {
      what = 'asked for'; says = ['<b>Don’t start work yet.</b> Send this link to your client. When they lock the money, this page turns green.'];
      acts = share('Share link') + (me.solo ? link('lock', 'Trying it alone? Play the client') : '');
    } else {
      what = 'to lock for this job'; says = ['The worker can start once it’s locked. You can’t take it back yourself.', `${days} after you lock it they can collect it, finished or not. You can freeze it before then, but only they can send it back.`, 'Only lock it if you know who sent this. We haven’t checked who they are.'];
      acts = main('lock', 'Review and lock') + link('identify', 'I’m the worker');
    }
  } else if (at === 'locked') {
    if (client) {
      what = 'held for the worker'; says = [`${timer} to freeze it if you’re unhappy. From ${due} the worker can collect it.`];
      acts = main('release', 'Pay the worker now') + alt('object', 'Freeze payment');
    } else if (worker) {
      what = 'is locked for you'; says = ['<b>You can start work.</b> The client can’t take it back, and neither can we.', `You can collect it from ${due} (${timer}). The client can pay sooner. They can also freeze it before then. Then it’s stuck, maybe for good, unless they pay or you give it back.`];
      acts = '<button type="button" class="btn" data-remind>Add a reminder</button>' + link('give_back', 'Can’t do the job? Give it back');
    } else {
      what = 'held for one worker'; says = [me?.stranger ? '<b class="bad">This doesn’t pay any wallet you’ve used in this browser.</b> If you’re the worker, don’t start work: ask your client to use the link you made.' : `<b>Are you the worker? Don’t start yet.</b> Connect your wallet first, to check this money is really for you.`, `From ${due} it can be paid to ${esc(short(terms.worker))}, unless the client freezes it before then.`];
      acts = main('identify', me?.stranger ? 'Try another wallet' : 'Connect wallet to check');
    }
  } else if (at === 'checking') {
    what = 'was locked'; says = ['Checking with Stellar whether the client froze it in time.'];
  } else if (at === 'ready') {
    what = worker ? 'is yours to collect' : 'is ready for the worker';
    says = [worker ? 'The client didn’t freeze it in time, so it’s yours.' : client ? 'The time to freeze it has passed.' : 'Anyone can send this payment. It can only go to the worker.'];
    acts = main('collect', worker ? `Collect ${xlm}` : 'Pay the worker');
  } else if (at === 'objected') {
    if (client) {
      what = 'on hold, not refunded'; says = ['You get it back only if the worker returns it. Tell them what’s wrong. If neither of you gives way, it stays here for good.'];
      acts = '<button type="button" class="btn" data-copy="client">Copy a message for them</button>' + alt('release', 'Pay the worker');
    } else if (worker) {
      what = 'frozen by the client'; says = ['They can’t take it back, but you can’t collect it either. Ask them what needs fixing. If neither of you gives way, it stays here for good.'];
      acts = '<button type="button" class="btn" data-copy="worker">Copy a message for them</button>' + link('give_back', 'Give it back');
    } else {
      what = 'is frozen'; says = ['The client isn’t happy with the work. The money stays here until they pay or the worker gives it back. Nobody else can decide.'];
      acts = main('identify', 'Is it yours? Connect wallet');
    }
  } else if (at === 'paid') { what = worker ? 'paid to you' : 'paid to the worker'; says = ['Done. This is final.']; } else { what = client ? 'is back in your wallet' : 'went back to the client'; says = ['The worker gave it back. This is final.']; }

  const open = at === 'waiting' || at === 'paid' || at === 'returned', live = at === 'locked' || at === 'objected', unsure = stale && !['paid', 'returned'].includes(at);
  // Green means one thing: this money is for you. Only the worker's own wallet earns it, and only while we know it is true.
  return { at, stale: unsure, body: `${at}${worker && !stale ? ' yours' : ''}`, title: `${STATE[at]}: ${xlm}`, html: `<article class="slip">
    <p class="state">${STATE[at]}</p>
    <h1 class="sum" tabindex="-1">${amount(terms.amount)} ${what}</h1>
    <p class="job">“${esc(terms.note)}”</p>
    ${bolt(!open)}
    ${unsure ? `<p class="says bad">We can’t reach Stellar. This is how it stood at ${esc(when(readAt))}, and it may have changed.</p>` : ''}${says.map((s) => `<p class="says">${s}</p>`).join('')}
    ${acts && `<div class="acts">${acts}</div>`}
  </article>
  <details><summary>Details</summary><dl>
      <dt>Worker’s wallet, the only one it can pay</dt><dd><code>${esc(terms.worker)}</code>${worker ? '<br><b>This is your wallet.</b>' : ''}</dd>
      ${deal ? `<dt>Client’s wallet</dt><dd><code>${esc(deal.client)}</code>${client ? '<br><b>This is your wallet.</b>' : ''}</dd>` : `<dt>The worker can collect</dt><dd>${days} after it is locked, or sooner if the client pays</dd>`}</dl>
      ${live || (at === 'ready' && !worker) ? `<p class="says">${who}</p>` : ''}
      ${live && !(worker && !client) ? `<p class="says">Don’t believe the money is stuck? ${link('cheat', 'Try to take it')}. This sends a real attempt to Stellar, signed by your wallet.</p>` : ''}
  </details>` };
}
