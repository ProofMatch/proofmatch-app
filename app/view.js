// What a deal looks like. Rendered on the server for the first paint and link previews, then by the browser as it changes.
// Every dynamic value goes through esc().
import { fmt } from './amount.js';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const span = (s) => { const [n, unit] = s < 3600 ? [s / 60, 'minute'] : s < 86_400 ? [s / 3600, 'hour'] : [s / 86_400, 'day']; const r = Math.round(n * 10) / 10; return `${r} ${unit}${r === 1 ? '' : 's'}`; };
const short = (a) => `${a.slice(0, 6)}…${a.slice(-6)}`;

export const phase = (deal, now) => (!deal ? 'waiting' : deal.status === 'locked' && now >= deal.due ? 'ready' : deal.status);

const button = (action, text, main) => `<button type="button" class="${main ? 'share' : 'quiet'}" data-act="${action}">${text}</button>`;

/** me: { worker, client } once we know which wallet is looking, otherwise null. when: seconds -> text. */
export function dealView({ terms, deal, now, me = null, when }) {
  const at = phase(deal, now), xlm = `${fmt(terms.amount)} XLM`, job = `“${esc(terms.note)}”`, due = deal && esc(when(deal.due));
  const you = !!me?.worker;
  const head = {
    waiting: ['wait-tag', 'Not locked yet', `${xlm} for ${job}`, 'Don’t start work yet. This page turns green when the money is locked.'],
    locked: ['ok-tag', '✓ Locked', you ? `${xlm} is locked for you` : `${xlm} is locked for ${job}`, `The client can’t take it back. Neither can we. From ${due} ${you ? 'you can collect it' : 'it can be paid out'}, unless the client objects before then.`],
    ready: ['ok-tag', '✓ Ready to collect', `${xlm} is ready to be paid`, 'The deadline passed and the client did not object. Anyone can press the button. The money can only go to the worker.'],
    objected: ['wait-tag', 'The client objected', `${xlm} is frozen`, 'The client still can’t take it back. It stays locked until the client pays or the worker gives it back. Talk to each other: nobody else can decide.'],
    paid: ['ok-tag', '✓ Paid', `${xlm} was paid to ${you ? 'you' : 'the worker'}`, `For ${job}. This is final.`],
    returned: ['muted-tag', 'Returned', `${xlm} went back to the client`, `The worker gave it back. For ${job}.`],
  }[at];

  const client = !me || me.client, worker = !me || me.worker, groups = [];
  const group = (title, text, ...buttons) => groups.push(`<section class="card act"><h2 class="card-t">${title}</h2><p class="p">${text}</p><div class="actions">${buttons.join('')}</div></section>`);
  if (at === 'waiting') {
    if (!you) group('Are you the client?', `Lock the money to show you mean it. <b>You can’t take it back.</b> The worker can collect it ${esc(span(terms.period))} after you lock it, unless you object first.`, button('lock', `Lock ${xlm}`, true));
    else group('Send this link to your client', 'They lock the money here. Keep this page open and watch it turn green.', '<button type="button" class="share" data-share>Copy link</button>');
    if (me?.solo) group('Trying it alone?', 'Play the client too, with a second test wallet.', button('lock', `Lock ${xlm} as the client`));
  }
  if (at === 'ready') group('Collect the payment', `It goes to ${esc(short(terms.worker))}.`, button('collect', `Pay ${xlm} to the worker`, true));
  if (at === 'locked' && client) group(me ? 'You are the client' : 'If you are the client', 'Happy with the work? Pay now. Not happy? Object before the deadline, and the money stays frozen until one of you gives way.', button('release', 'Pay now', !!me), button('object', 'Object'));
  if (at === 'objected' && client) group(me ? 'You are the client' : 'If you are the client', 'Paying ends the freeze.', button('release', `Pay ${xlm}`, !!me));
  if ((at === 'locked' || at === 'objected') && worker) group(me ? 'You are the worker' : 'If you are the worker', 'Can’t do the job? Give the money back.', button('give_back', 'Give it back'));
  if ((at === 'locked' || at === 'objected') && !(you && !me.client)) {
    group('Don’t believe it? Try to cheat.', 'This sends a real attempt to pull the money out to Stellar, signed by your wallet. Watch what happens.', button('cheat', 'Try to take the money back'));
  }

  return { at, title: `${head[1].replace('✓ ', '')}: ${xlm}`, html: `<article class="card deal ${at}">
    <p class="${head[0]}">${head[1]}</p><h1 class="h">${head[2]}</h1><p class="lead">${head[3]}</p>
    <p class="test-tag">Testnet: this is test money with no real value.</p>
    <dl>
      <dt>Pays only this wallet</dt><dd><code>${esc(terms.worker)}</code><br><span class="${you ? 'ok-tag' : 'muted'}">${you ? '✓ This is your wallet.' : 'Are you the worker? Check that this is your wallet. If it isn’t, this money is not for you.'}</span></dd>
      <dt>Job</dt><dd>${job}</dd>
      ${deal ? `<dt>Locked by</dt><dd><code>${esc(deal.client)}</code></dd>` : `<dt>Can be collected</dt><dd>${esc(span(terms.period))} after it is locked, or sooner if the client pays</dd>`}
    </dl></article>${groups.join('')}` };
}
