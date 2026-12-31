// Server-rendered pages. Every dynamic value goes through esc().
import { fmt } from './amount.js';
import { esc, jobView, span } from './view.js';

export const LOGO = '<a href="/" class="logo" aria-label="ProofMatch home"><svg viewBox="0 0 28 20" width="28" height="20" aria-hidden="true" fill="currentColor"><rect x="0" y="6" width="22" height="8" rx="1.5"/><rect x="9" y="2" width="4" height="16" rx="2"/><path d="M23.500 1H28v18h-4.500z"/></svg>ProofMatch</a>';
const TEST = '<p class="test">Test money only. Don’t do real work for it.</p>';

const layout = (title, head, body, cls = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#14213d"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${title}</title><meta name="robots" content="noindex">${head}<link rel="stylesheet" href="/site.css"></head>
<body class="${cls}">${TEST}<header class="bar">${LOGO}<nav><a href="/#how">How it works</a></nav></header><main class="col">${body}</main></body></html>`;

export const messagePage = (title, text, retry = false) => layout(`${esc(title)} · ProofMatch`, '', `<h1 class="mid">${esc(title)}</h1><p>${esc(text)}</p>${retry ? '<p><a href="">Try again now</a></p>' : ''}<p><a href="/">Go to ProofMatch</a></p>`);

export const WALLETS = `<dialog id="wallets" aria-labelledby="wallets-t"><h2 id="wallets-t">Choose your wallet</h2>
  <p class="hint" id="wallets-why"></p>
  <div class="wallets">
    <button class="wallet" type="button" data-wallet="varial"><b>Varial</b><small>Browser extension, formerly Freighter</small></button>
    <button class="wallet" type="button" data-wallet="albedo"><b>Albedo</b><small>Works on phones, nothing to install. New to it? You’ll set a password and save 24 words.</small></button>
    <button class="wallet" type="button" data-wallet="test"><b>Just trying it out</b><small>We make a test wallet that lives only in this browser. Clear your browser data and it’s gone, with any money in it.</small></button>
  </div><button type="button" class="link" data-close>Cancel</button></dialog>
<p id="status" class="status" role="status"></p>
<p class="acts"><button class="btn" id="albedo-sign" type="button" hidden>Continue to Albedo</button><button class="link" id="cancel" type="button" hidden>Cancel</button></p>`;

export function jobPage({ code, terms, job, ledger, now, contract, origin }) {
  const when = (s) => `${new Date(s * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
  const v = jobView({ terms, job, now, when }), days = esc(span(terms.period));
  const html = v.html.replaceAll('<button ', '<button disabled '); // until job.js is there to answer a press
  const about = `${terms.steps} ${terms.steps === 1 ? 'step' : 'steps'} of ${fmt(terms.amount)} XLM. Open the link for the live status. Test money on Stellar testnet.`;
  return layout(`${esc(v.title)} · ProofMatch`,
    `<meta property="og:type" content="website"><meta property="og:title" content="${esc(terms.note)}: one paid step at a time"><meta property="og:description" content="${esc(about)}"><meta property="og:image" content="${esc(origin)}/og-deal.png"><meta name="twitter:card" content="summary_large_image">`,
    `<p class="sr" id="live" role="status"></p>
    <div id="job" data-code="${esc(code)}" data-worker="${esc(terms.worker)}" data-amount="${terms.amount}" data-steps="${terms.steps}" data-period="${terms.period}" data-note="${esc(terms.note)}" data-job="${esc(JSON.stringify(job))}" data-ledger="${ledger}" data-now="${now}">${html}</div>
    ${WALLETS}
    <dialog id="sure" aria-labelledby="sure-t" aria-describedby="sure-list"><h2 id="sure-t" tabindex="-1" autofocus></h2><ul id="sure-list"></ul><div class="acts"><button type="button" class="btn" id="sure-yes"></button><button type="button" class="link" data-close>Not now</button></div></dialog>
    <details><summary>How it works, and what it can’t do</summary><ul>
      <li>A smart contract on Stellar holds the money for each step. It has no owner, no fee and can’t be changed, so not even ProofMatch can move it.</li>
      <li>There’s no judge. If the client objects and the two of you don’t settle it within ${days}, that step is split in half.</li>
      <li>So each side can lose something: at most half of each step held when things go wrong, or two full steps for a client who never answers.</li>
      <li>Later steps come from the client’s wallet when they’re due. If the money isn’t there, the step isn’t funded and this page says so.</li>
      <li>The amounts, the job and both wallets are public. Nothing here has been audited.</li></ul>
      <p class="says"><a href="https://stellar.expert/explorer/testnet/contract/${esc(contract)}">See the contract on Stellar</a></p></details>
    ${v.at === 'waiting' ? '' : '<p><a href="/app">Make a link for your own job</a></p>'}<script type="module" src="/job.js"></script>`, v.at);
}
