// The contract's rules again, in JavaScript, so the pages can be tested without Stellar. Mirrors src/lib.rs in proofmatch-contracts.
const no = (code) => { throw Object.assign(new Error(code), { code }); };

/** The job after `action`, or an error with the contract's reason. `broke`: the client's wallet can't cover the next step. */
export function rules(action, who, terms, before, now, broke = false, dry = false, named = 0) {
  const n = Number(terms.steps), step = BigInt(terms.amount), j = before && { ...before };
  if (action === 'start') { if (j) no('already_started'); if (who === terms.worker) no('bad_terms'); return { client: who, stage: 'working', flow: 'going', by: 0, funded: 1, done: 0, earned: '0', owedWorker: '0', owedClient: '0' }; }
  if (!j) no('not_started');
  const ended = () => j.done === n || j.flow === 'over' || (j.flow === 'stopped' && action !== 'resume');
  if (j.funded === j.done && ended()) no('finished');
  if (!dry && ((['deliver', 'give_back'].includes(action) && who !== terms.worker) || (['approve', 'object', 'stop', 'resume'].includes(action) && who !== j.client))) no('refused');
  const draw = () => { if (j.funded < n) { if (broke) j.flow = 'paused'; else j.funded++; } };
  const pay = (worker) => { j.done++; j.stage = 'working'; j.earned = String(BigInt(j.earned) + worker); j.by = j.flow === 'stopped' && j.funded > j.done ? now + terms.period : 0; };
  const silence = () => { pay(step); if (j.flow === 'going') j.flow = 'paused'; };
  const act = {
    deliver() { if (j.stage === 'review' && now >= j.by) silence(); if (j.stage !== 'working') no('in_review'); if (j.funded === j.done) no('not_funded'); if (j.flow === 'stopped' && now >= j.by) no('too_late'); j.stage = 'review'; j.by = now + terms.period; if (j.flow === 'going') draw(); },
    approve() { if (j.stage === 'working' || named !== j.done + 1) no('not_in_review'); pay(step); },
    object() { if (j.stage !== 'review' || named !== j.done + 1) no('not_in_review'); if (now >= j.by) no('too_late'); j.stage = 'disputed'; j.by = now + terms.period; j.flow = 'stopped'; },
    stop() { if (j.flow === 'stopped') no('already_stopped'); j.flow = 'stopped'; if (j.stage === 'working' && j.funded > j.done) j.by = now + terms.period; },
    resume() { if (j.flow === 'going') no('already_going'); if (j.stage === 'disputed') no('in_review'); if (j.stage === 'working') j.by = 0; j.flow = 'going'; if (j.funded < n && j.funded - j.done < (j.stage === 'review' ? 2 : 1)) { if (broke) no('not_enough'); j.funded++; } },
    give_back() { j.done = j.funded; j.stage = 'working'; j.by = 0; j.flow = 'over'; },
    settle() { if (!j.by || now < j.by) no('too_early'); if (j.stage === 'review') silence(); else pay(j.stage === 'disputed' ? step - step / 2n : 0n); },
  };
  act[action](); return j;
}
