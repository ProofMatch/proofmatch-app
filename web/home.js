// The landing page's slip: lock it, then try to steal it. Runs on the page only; real ones run on Stellar.
const $ = (id) => document.getElementById(id), body = document.body, bolt = document.querySelector('#try .bolt');
const STEPS = {
  open: ['Not locked yet', 'You’re the client. Go on, lock it.', 'Lock 500 XLM'],
  shut: ['Locked', 'The page went green: the worker can start. Now try to get your money back.', 'Take it back'],
  held: ['Still locked', 'Refused, and on a real one Stellar refuses too. Only the worker can send it back.', 'Try again'],
};
let step = 'open', tries = 0;
function show(next) {
  step = next; const [state, text, label] = STEPS[step];
  $('try-state').textContent = state; $('try-text').textContent = text; $('try-go').textContent = label; $('try-reset').hidden = step === 'open';
  bolt.classList.toggle('shut', step !== 'open'); body.className = step === 'open' ? '' : 'locked yours';
}
$('try-go').onclick = () => {
  if (step === 'open') return show('shut');
  const mine = ++tries; bolt.classList.remove('rattle'); void bolt.offsetWidth; bolt.classList.add('rattle');
  $('try-go').disabled = true; $('try-text').textContent = 'Pulling…';
  setTimeout(() => { if (mine !== tries) return; bolt.classList.remove('rattle'); $('try-go').disabled = false; show('held'); $('try-go').focus({ preventScroll: true }); }, 1500);
};
$('try-reset').onclick = () => { tries++; bolt.classList.remove('rattle'); $('try-go').disabled = false; show('open'); $('try-go').focus({ preventScroll: true }); };
$('try-go').disabled = false;
