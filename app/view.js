// What a job looks like. Rendered on the server for the first paint and link previews, then by the browser as it changes.
// The worker gets one word: Work, Wait or Stop. The client gets one decision. Every dynamic value goes through esc().
import { fmt } from './amount.js';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
export const span = (s) => (s < 3600 ? plural(Math.round(s / 60), 'minute') : s < 86_400 ? plural(Math.round(s / 3600), 'hour') : plural(Math.round(s / 86_400), 'day'));
export function left(s) {
  if (s <= 0) return 'no time';
  const d = Math.floor(s / 86_400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  return d ? `${plural(d, 'day')}${h ? ` ${plural(h, 'hour')}` : ''}` : h ? `${plural(h, 'hour')}${m ? ` ${plural(m, 'minute')}` : ''}` : m ? plural(m, 'minute') : 'less than a minute';
}
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-6)}`;
export const total = (terms) => BigInt(terms.amount) * BigInt(terms.steps);
// SETTLE: a press in the last second before a deadline takes a few more to show up on Stellar.
export const SETTLE = 15;

/** Where a job stands. `at` names the screen, `next` is the funded step to work on, `inHand` the step waiting for an answer. */
export function where(job, terms, now, readAt = now) {
  if (!job) return { at: 'waiting' };
  const held = job.funded - job.done, ended = job.flow === 'stopped' || job.flow === 'over', oldest = job.done + 1;
  const passed = job.by > 0 && now >= job.by, sure = passed && readAt >= job.by + SETTLE, base = { passed, sure, oldest };
  if (job.done === Number(terms.steps)) return { ...base, at: 'done' };
  if (!held) return { ...base, at: ended ? 'ended' : 'unfunded' };
  if (job.stage === 'disputed') return { ...base, at: 'disputed', inHand: oldest };
  if (job.stage === 'review') { const next = held === 2 ? oldest + 1 : 0; return { ...base, at: next && !ended ? 'work' : 'review', inHand: oldest, next }; }
  return { ...base, at: ended ? 'wrapup' : 'work', next: oldest };
}
export const STATE = { waiting: 'Not started', work: 'Working', review: 'Waiting for an answer', disputed: 'Objection', wrapup: 'Stopping', unfunded: 'Next step not funded', done: 'Finished', ended: 'Ended' };

// One block per step. Shape and words carry it, not colour alone.
function track(job, terms, w) {
  const n = Number(terms.steps), of = (i) => (!job ? 'later' : i <= job.done ? 'settled' : i === w.inHand ? (w.at === 'disputed' ? 'argued' : 'handed') : i <= job.funded ? 'funded' : 'later');
  const all = Array.from({ length: n }, (_, i) => of(i + 1)), many = (k) => all.filter((x) => x === k).length;
  const words = [[many('settled'), 'settled'], [many('handed'), 'handed over'], [many('argued'), 'objected to'], [many('funded'), 'funded'], [many('later'), 'not funded yet']].filter(([c]) => c).map(([c, t]) => `${c} ${t}`).join(', ');
  return `<div class="track${n > 12 ? ' many' : ''}" aria-hidden="true">${all.map((k) => `<i class="${k}"></i>`).join('')}</div>${job ? `<p class="hint">${plural(n, 'step')}: ${words}</p>` : ''}`;
}

const main = (act, text) => `<button type="button" class="btn" data-act="${act}">${text}</button>`;
const alt = (act, text) => `<button type="button" class="btn alt" data-act="${act}">${text}</button>`;
const link = (act, text) => `<button type="button" class="link" data-act="${act}">${text}</button>`;
const message = (to) => `<button type="button" class="btn alt" data-copy="${to}">Copy a message for them</button>`;

/** me: { worker, client, solo, both, stranger } once we know which wallet is looking, otherwise null. readAt: when the chain last answered. when: seconds -> text. */
export function jobView({ terms, job, now, readAt = now, me = null, when }) {
  const w = where(job, terms, now, readAt), { at, next, inHand, passed, sure } = w, n = Number(terms.steps), step = `${fmt(terms.amount)} XLM`, half = `${fmt(BigInt(terms.amount) / 2n)} XLM`;
  const stale = now - readAt > 45, worker = !!me?.worker, client = !!me?.client, days = esc(span(terms.period)), earned = `${fmt(job?.earned ?? 0)} XLM`;
  const timer = job?.by ? `<b class="left" data-due="${job.by}">${left(job.by - now)}</b>` : '', date = job?.by ? esc(when(job.by)) : '';
  const stopped = job?.flow === 'stopped', more = job && job.funded < n;
  let big, what, says = [], acts = '', after = 0;
  if (at === 'waiting') {
    if (worker) {
      big = 'Not yet.'; what = 'Don’t start work until your client starts the job.';
      says = ['Send them this link. When the first step is funded, this page turns green and says <b>Work</b>.'];
      acts = '<button type="button" class="btn" data-share>Share link</button>' + (me.solo ? link('start', 'Trying it alone? Play the client') : '');
    } else {
      big = step; what = n > 1 ? `gets you started. ${n} steps, ${fmt(total(terms))} XLM if you go all the way.` : 'for the whole job, in one step.';
      says = [n > 1 ? 'You pay one step at a time. Each time work is handed over, the next step funds itself.' : 'The money is held until the work is handed over.',
        `You then have ${days} to approve it or say something’s wrong. If you say nothing, that step is paid${n > 1 ? ', but no new one is funded' : ''}.`,
        n > 1 ? '<b>Stop whenever you like.</b> Never more than two steps are held at once.' : 'You can stop before it’s handed over.', 'Only start if you know who sent this. We haven’t checked who they are.'];
      acts = main('start', `Start with ${step}`) + link('identify', 'I’m the worker');
    }
  } else if (at === 'done' || at === 'ended') {
    big = at === 'done' ? 'Done.' : 'Ended.'; what = worker ? `You earned ${earned}.` : `${earned} went to the worker.`;
    says = [at === 'done' ? `All ${plural(n, 'step')} settled.` : `${job.done} of ${plural(n, 'step')} settled. ${job.flow === 'over' ? 'The worker left the job.' : 'Nothing more will be funded.'}`];
    if (at === 'ended' && client && stopped) acts = alt('resume', `Carry on with ${step}`);
  } else if (worker) {
    if (at === 'work') {
      big = 'Work.'; what = `Step ${next} of ${n} is funded.`;
      says = [`${step} is held for it. If the client stops, you still get ${days} to hand it over.`];
      if (inHand) {
        says.push(passed ? (sure ? `The client didn’t answer on step ${inHand}, so it’s yours.` : `Checking with Stellar whether the client answered on step ${inHand}.`) : `Step ${inHand} is with the client. If they say nothing within ${timer}, you’re paid.`);
        acts = sure ? main('settle', `Collect ${step}`) : '';
      } else {
        says.push(!more ? 'This is the last step.' : job.flow === 'going' ? 'Hand it over when it’s ready, and the next step funds itself.' : `<b>Step ${next + 1} isn’t funded yet.</b> The client has to come back first.`);
        acts = main('deliver', `Hand over step ${next}`);
      }
    } else if (at === 'review') {
      big = 'Wait.'; what = `Step ${inHand} is with the client.`;
      says = [passed ? (sure ? 'They didn’t answer in time, so it’s yours.' : 'Checking with Stellar whether they answered in time.') : `If they say nothing within ${timer}, you’re paid ${step}.`];
      if (stopped) says.push(next ? `They’ve stopped the job. Step ${next} is still funded: once this one is settled you get ${days} to hand it over.` : 'They’ve stopped the job after this step.'); else if (more) says.push(`<b>Don’t start step ${inHand + 1}.</b> It isn’t funded.`);
      acts = sure ? main('settle', `Collect ${step}`) : '';
    } else if (at === 'wrapup') {
      big = passed ? 'Stop work.' : 'Finish up.'; what = passed ? `The time to hand over step ${next} has passed.` : `The client has stopped after step ${next}.`;
      says = [passed ? `${step} can go back to the client.` : `You have ${timer} to hand over what you’ve done, until ${date}. After that the ${step} goes back to them.`];
      acts = passed ? '' : main('deliver', `Hand over step ${next}`);
    } else if (at === 'disputed') {
      big = 'Stop work.'; what = `The client isn’t happy with step ${inHand}.`;
      says = [passed ? 'You didn’t settle it in time, so the step can be split now.' : `You have ${timer} to sort it out together. They can still pay you in full. If nothing is agreed, you each get half: ${half}.`];
      if ((after = job.funded > inHand ? inHand + 1 : 0)) says.push(`Step ${after} is funded too. Once this is settled you get ${days} to hand it over.`);
      acts = passed ? main('settle', 'Split it now') : message('client');
    } else {
      big = 'Stop work.'; what = `Step ${w.oldest} isn’t funded.`;
      says = ['Either the client went quiet or their wallet couldn’t cover it. This page turns green again when they carry on.'];
      acts = '<button type="button" class="btn" data-share>Share link</button>';
    }
    if (at !== 'unfunded') acts += link('give_back', 'Leave the job and return the money');
  } else if (client) {
    if (inHand && at !== 'disputed') {
      big = passed ? step : `Happy with step ${inHand}?`; what = passed ? `goes to the worker for step ${inHand}.` : `${step} goes to the worker when you approve.`;
      says = [passed ? 'You didn’t answer in time, so the step counts as approved.' : `You have ${timer}, until ${date}. If you say nothing it’s paid${more ? ', and no new step is funded' : ''}.`];
      if (next) says.push(stopped ? `You’ve stopped the job. Step ${next} was already funded, so the worker can still hand it over.` : `Step ${next} is funded, so the worker can carry on meanwhile.`);
      acts = passed ? (sure ? main('settle', 'Pay the worker') : '') : main('approve', `Approve step ${inHand}`) + alt('object', 'Something’s wrong');
      acts += stopped ? '' : link('stop', next || !more ? 'Stop the job' : 'Stop after this step');
    } else if (at === 'work') {
      big = `Step ${next}`; what = `of ${n} is being worked on.`; says = [`${step} is held for it. You’ll be asked when it’s handed over.`];
      if (more) says.push(job.flow === 'going' ? `When that happens, step ${next + 1} funds itself from your wallet.` : `<b>Step ${next + 1} won’t fund itself</b>, because the last answer didn’t come in time or your wallet couldn’t cover it.`);
      acts = (more && job.flow === 'paused' ? main('resume', 'Carry on') : '') + alt('stop', 'Stop the job');
    } else if (at === 'wrapup') {
      big = 'Stopped.'; what = passed ? `Step ${next} was never handed over.` : `The worker has ${timer} to hand over step ${next}.`;
      says = [passed ? `The ${step} is yours again.` : `If they don’t, by ${date}, you get the ${step} back. If they do, you can still approve it or object.`];
      acts = (passed ? main('settle', `Get ${step} back`) : '') + (passed ? link : alt)('resume', 'Changed your mind? Carry on');
    } else if (at === 'disputed') {
      big = passed ? 'Split it.' : `Step ${inHand}`; what = passed ? 'You two didn’t settle it in time.' : 'is on hold.';
      says = [passed ? `Each of you gets ${half}.` : `You have ${timer} to agree. If nothing is agreed, you each get half: ${half}. Nothing new is funded.`];
      acts = passed ? main('settle', 'Split it now') : message('worker') + alt('approve', 'Sorted? Pay in full');
    } else {
      big = `Step ${w.oldest}`; what = 'isn’t funded.'; says = ['The worker has been told to stop. Nothing leaves your wallet until you say so.'];
      acts = main('resume', `Fund it and carry on`) + link('stop', 'End the job here');
    }
  } else {
    big = `Step ${next || inHand || w.oldest}`; what = { work: `of ${n} is funded.`, review: 'is waiting for the client’s answer.', disputed: 'is on hold. The client objected.', wrapup: 'is the last. The client has stopped the job.', unfunded: 'isn’t funded.' }[at];
    says = [me?.stranger ? '<b class="bad">This doesn’t pay any wallet you’ve used in this browser.</b> If you’re the worker, don’t work: ask your client to use the link you made.' : '<b>Are you the worker? Don’t start yet.</b> Connect your wallet first, to check this job really pays you.'];
    acts = main('identify', me?.stranger ? 'Try another wallet' : 'Connect wallet to check');
  }
  const owed = BigInt((worker ? job?.owedWorker : client && job?.owedClient) || 0);
  if (owed) { says.push(`<b class="bad">${fmt(owed)} XLM couldn’t be delivered to your wallet.</b> It’s kept for you here.`); acts += alt('claim', 'Try again'); }

  const unsure = stale && !['done', 'ended'].includes(at), known = worker || client, title = `${STATE[at]}: ${terms.note}`;
  // Green means one thing: this step's money is held for you. Only the worker's own wallet earns it, and only while we know it is true.
  const light = !worker || unsure ? '' : at === 'work' || at === 'done' ? ' go' : at === 'disputed' || at === 'unfunded' || (at === 'wrapup' && passed) ? ' halt' : '';
  return { at, key: `${at}|${w.oldest}|${inHand || 0}|${passed}`, stale: unsure, body: at + light, title, html: `${me?.both ? `<div class="both"><span>You’re playing both sides. See it as</span>${['worker', 'client'].map((r) => `<button type="button" data-as="${r}" aria-pressed="${me.both === r}">${r}</button>`).join('')}</div>` : ''}<article class="slip">
    <p class="job">${esc(terms.note)}</p>
    <h1 class="sum" tabindex="-1"><span class="amt${big.length > 14 ? ' m' : big.length > 9 ? ' s' : ''}">${big}</span> ${what}</h1>
    ${track(job, terms, w)}
    ${unsure ? `<p class="says bad">We can’t reach Stellar. This is how it stood at ${esc(when(readAt))}, and it may have changed.</p>` : ''}${says.map((s) => `<p class="says">${s}</p>`).join('')}
    ${acts && `<div class="acts">${acts}</div>`}
  </article>
  <details><summary>Details</summary><dl>
      <dt>The job</dt><dd>${plural(n, 'step')} of ${step}, ${fmt(total(terms))} XLM in total</dd>
      ${job ? `<dt>Paid to the worker so far</dt><dd>${earned}</dd>` : ''}
      <dt>Time to answer, to settle an objection, or to hand over after a stop</dt><dd>${days} each</dd>
      <dt>Worker’s wallet</dt><dd><code>${esc(terms.worker)}</code>${worker ? '<br><b>This is your wallet.</b>' : ''}</dd>
      ${job ? `<dt>Client’s wallet</dt><dd><code>${esc(job.client)}</code>${client ? '<br><b>This is your wallet.</b>' : ''}</dd>` : ''}</dl>
      ${job && known ? `<p class="says">${link('identify', 'Use a different wallet')}</p>` : ''}
  </details>` };
}
