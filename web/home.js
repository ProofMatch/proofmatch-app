// The landing page's slip: play a five-step job. Runs on the page only; real ones run on Stellar.
const $ = (id) => document.getElementById(id), N = 5, body = document.body;
let on, done, handed, stopped;
const press = (id, text) => { $(id).hidden = !text; if (text) $(id).textContent = text; };
function show(big, what, text, go, stop) {
  $('try-big').textContent = big; $('try-what').textContent = what; $('try-text').textContent = text; press('try-go', go); press('try-stop', stop); $('try-reset').hidden = !on;
  $('try-track').replaceChildren(...Array.from({ length: N }, (_, i) => Object.assign(document.createElement('i'), { className: i < done ? 'settled' : handed && i === done ? 'handed' : on && i === done + (handed ? 1 : 0) && (!stopped || handed) ? 'funded' : 'later' })));
  body.className = stopped || (on && done === N) ? (stopped ? 'halt' : 'go') : on ? 'go' : '';
}
function draw() {
  if (!on) return show('Not yet.', 'Nothing is funded.', 'You’re the client. Start the job with one step.', 'Start with 100 XLM');
  if (stopped) return show('Stop work.', 'The client has stopped.', `You paid for ${done} of ${N} steps, and no more will be funded. In a real job the worker also gets time to hand over the step that was already funded.`);
  if (done === N) return show('Done.', 'Five steps, all paid.', 'One yes at the start, and nobody ever risked the whole job.');
  if (handed) return show(done + 2 > N ? 'Wait.' : 'Work.', done + 2 > N ? `Step ${N} is with the client.` : `Step ${done + 2} of ${N} is funded.`, `The worker handed over step ${done + 1}${done + 2 > N ? '' : `, so step ${done + 2} funded itself`}. You’re the client: happy?`, `Approve step ${done + 1}`, 'Stop the job');
  show('Work.', `Step ${done + 1} of ${N} is funded.`, 'The worker sees this green page and starts. Now be the worker.', `Hand over step ${done + 1}`);
}
$('try-go').onclick = () => { if (!on) on = true; else if (handed) { handed = false; done++; } else handed = true; draw(); };
$('try-stop').onclick = () => { handed = false; done++; stopped = true; draw(); $('try-reset').focus({ preventScroll: true }); };
const reset = () => { on = handed = stopped = false; done = 0; draw(); };
$('try-reset').onclick = () => { reset(); $('try-go').focus({ preventScroll: true }); };
reset(); $('try-go').disabled = $('try-stop').disabled = false;
