// The worker's page: describe the job, get a link.
import { parseAmount, fmt } from '../app/amount.js';
import { $, api, explain, funded, say, wallet } from './wallets.js';
import { wireShare } from './share.js';

const KEY = 'pm:links';
const links = () => { try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a.filter((x) => /^\/p\/[\w-]+$/.test(x?.url)) : []; } catch { return []; } };
function draw() {
  const all = links(); $('history').hidden = !all.length;
  $('links').replaceChildren(...all.map((x) => {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('a'), { href: x.url, textContent: `${x.amount} XLM for ${x.note}` }), Object.assign(document.createElement('small'), { textContent: new Date(x.at).toLocaleDateString(undefined, { dateStyle: 'medium' }) }));
    return li;
  }));
}

$('ask').onsubmit = async (e) => {
  e.preventDefault();
  const amount = parseAmount($('amount').value), note = $('note').value.trim();
  if (!amount) { $('amount').focus(); return say('Enter an amount above 0, such as 1,500 or 0.5. Use a dot for decimals, up to 7 places.', 'err'); }
  if (!note) { $('note').focus(); return say('Say what the job is, so your client recognises it.', 'err'); }
  const period = Number(new FormData($('ask')).get('period'));
  $('go').disabled = true;
  try {
    const w = await wallet('worker');
    say('Making your link…', 'spin');
    const { url } = await funded(w.address, () => api('/api/link', { worker: w.address, amount: fmt(amount), period, note }));
    try { localStorage.setItem(KEY, JSON.stringify([{ url, amount: fmt(amount), note, at: Date.now() }, ...links()].slice(0, 50))); } catch { /* storage blocked: the link is on screen */ }
    say();
    Object.assign($('done-link'), { href: url, textContent: location.origin + url }); $('open').href = url;
    $('done-title').textContent = `${fmt(amount)} XLM for ${note}`;
    wireShare($('share'), () => location.origin + url);
    $('ask').hidden = true; $('done').hidden = false; $('done').focus(); draw();
  } catch (err) { say(explain(err), 'err'); }
  $('go').disabled = false;
};
$('again').onclick = () => { $('done').hidden = true; $('ask').hidden = false; $('note').value = ''; $('note').focus(); };
$('forget').onclick = () => { if (confirm('Clear this list? The links keep working, but you will need your own copy of them.')) { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } draw(); } };
draw(); $('ask').hidden = false;
