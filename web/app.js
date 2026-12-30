// The worker's page: fill in the slip, get a link.
import { parseAmount, fmt } from '../app/amount.js';
import { phase, STATE } from '../app/view.js';
import { $, api, explain, funded, say, wallet } from './wallets.js';

const KEY = 'pm:links';
const links = () => { try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a.filter((x) => /^\/p\/[\w-]+$/.test(x?.url)) : []; } catch { return []; } };
function draw() {
  const all = links(); $('history').hidden = !all.length;
  $('links').replaceChildren(...all.map((x, i) => {
    const li = document.createElement('li'), a = Object.assign(document.createElement('a'), { href: x.url }), state = document.createElement('em');
    a.append(Object.assign(document.createElement('b'), { textContent: `${x.amount} XLM for ${x.note}` }), state); li.append(a);
    if (i < 10) api(`/api/deal${x.url.slice(2)}`).then((r) => { const at = phase(r.deal, r.now); state.textContent = STATE[at]; if (['locked', 'ready', 'paid'].includes(at)) state.className = 'good'; }, () => { state.textContent = 'Open to check'; });
    return li;
  }));
}
const wrong = (id, text = '') => { $(`${id}-err`).textContent = text; $(id).setAttribute('aria-invalid', String(!!text)); if (text) $(id).focus(); return !!text; };

$('ask').onsubmit = async (e) => {
  e.preventDefault(); wrong('note'); wrong('amount'); say();
  const amount = parseAmount($('amount').value), note = $('note').value.trim();
  if (!amount) return wrong('amount', 'Enter an amount above 0, such as 1,500 or 0.5. Use a dot for decimals.');
  if (!note) return wrong('note', 'Say what the job is, so your client recognises it.');
  const period = Number(new FormData($('ask')).get('period'));
  $('go').disabled = true;
  try {
    const w = await wallet('worker', 'This is where you get paid. Nothing is taken from it.');
    say('Making your link…', 'spin');
    const { url } = await funded(w.address, () => api('/api/link', { worker: w.address, amount: fmt(amount), period, note }));
    try { localStorage.setItem(KEY, JSON.stringify([{ url, amount: fmt(amount), note, at: Date.now() }, ...links()].slice(0, 50))); } catch { /* storage blocked: the next page has the link */ }
    location.href = url; return;
  } catch (err) { if (err.code === 'invalid_note') { say(); wrong('note', err.message); } else say(explain(err), err.message ? 'err' : ''); }
  $('go').disabled = false; if (document.activeElement === document.body) $('go').focus({ preventScroll: true });
};
addEventListener('pageshow', () => { $('go').disabled = false; draw(); }); // also when coming back with the Back button
$('forget').onclick = () => { if (confirm('Clear this list? The links keep working, but you will need your own copy of them.')) { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } draw(); } };
$('ask').hidden = false;
