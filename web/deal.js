// The payment page. Keeps itself up to date, so the worker sees it turn green.
import { dealView } from '../app/view.js';
import { $, api, explain, funded, mine, say, solo, wallet } from './wallets.js';
import { wireShare } from './share.js';

const root = $('deal'), { code, worker, amount, period, note } = root.dataset;
const terms = { worker, amount, period: Number(period), note };
const when = (s) => new Date(s * 1000).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
let deal = JSON.parse(root.dataset.deal), skew = Number(root.dataset.now) - Math.floor(Date.now() / 1000), shown, busy = false, pending = false, timer;

const now = () => Math.floor(Date.now() / 1000) + skew; // the server's clock, not this device's
function me() {
  const a = mine(), roles = { worker: a.includes(worker), client: !!deal && a.includes(deal.client), solo: solo(worker) };
  return roles.worker || roles.client ? roles : null;
}
function draw() {
  const v = dealView({ terms, deal, now: now(), me: me(), when }), next = JSON.stringify([v.html]);
  if (next === shown) return; // leave the page alone: a redraw would drop keyboard focus
  if (pending) { pending = false; say(); } // the change we were waiting for
  shown = next; root.innerHTML = v.html; document.title = `${v.title} · ProofMatch`; document.body.className = `glow ${v.at}`;
  root.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => act(b.dataset.act); });
  root.querySelectorAll('[data-share]').forEach((b) => wireShare(b, () => location.origin + location.pathname));
  lockButtons();
}
const lockButtons = () => root.querySelectorAll('[data-act]').forEach((b) => { b.disabled = busy; });
async function refresh() {
  const r = await api(`/api/deal/${code}`);
  deal = r.deal; skew = r.now - Math.floor(Date.now() / 1000); draw();
}
async function watch() {
  clearTimeout(timer);
  if (!document.hidden) await refresh().catch(() => {}); // keeps showing the last known state; a reload says if Stellar is down
  timer = setTimeout(watch, deal ? 15_000 : 4_000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) watch(); });

const SURE = {
  release: 'Pay the worker now? This is final.',
  object: 'Object? The money stays frozen until you pay or the worker gives it back. You will not get it back on your own.',
  give_back: 'Give the money back to the client? This is final.',
};
const DONE = { lock: 'Locked. Send the worker this same link: it is green for them too.', release: 'Paid.', object: 'Your objection is recorded. The money is frozen.', give_back: 'The money went back to the client.', collect: 'Paid.' };

async function act(action) {
  if (busy || (SURE[action] && !confirm(SURE[action]))) return;
  busy = true; lockButtons(); $('refused').hidden = true;
  try {
    const w = await wallet(action === 'give_back' ? 'worker' : 'client');
    say('Preparing…', 'spin');
    const { xdr } = await funded(w.address, () => api('/api/tx', { action, account: w.address, code }));
    say('Waiting for your approval…', 'spin');
    const signed = await w.sign(xdr);
    say(action === 'cheat' ? 'Sending your attempt to Stellar…' : 'Waiting for Stellar to confirm. This takes about 5 seconds.', 'spin');
    const r = await api('/api/submit', { xdr: signed });
    await refresh().catch(() => {});
    if (r.result === 'pending') { pending = true; say('Stellar is slow right now. This page updates by itself when it goes through. Don’t send it again.', 'spin'); }
    else if (action === 'cheat' && r.result === 'refused') {
      say(); $('refused-tx').href = `https://stellar.expert/explorer/testnet/tx/${r.hash}`;
      $('refused').hidden = false; $('refused').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('refused').focus({ preventScroll: true });
    } else if (r.result === 'refused') say('Stellar refused this, so nothing moved. The payment may have just changed: check above, then try again.', 'err');
    else { say(DONE[action], 'good'); scrollTo({ top: 0, behavior: 'smooth' }); }
  } catch (e) { say(explain(e), 'err'); refresh().catch(() => {}); }
  busy = false; lockButtons();
}
draw(); setInterval(draw, 1000); /* deadlines pass even when Stellar does not answer */ timer = setTimeout(watch, 4_000); // the page arrived with fresh state
