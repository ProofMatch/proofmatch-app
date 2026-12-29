// Server-rendered pages. Every dynamic value goes through esc().
import { fmt } from './amount.js';
import { dealView, esc } from './view.js';

const LOGO = `<a href="/" class="logo" aria-label="ProofMatch home"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" fill="#f0f0f2"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#111113" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span><b>PROOF</b>MATCH</span></a>`;

const layout = (title, head, body, cls = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#111113"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${title}</title><meta name="robots" content="noindex">${head}<link rel="stylesheet" href="/site.css"></head>
<body class="glow ${cls}"><header class="wrap bar"><div class="in">${LOGO}<nav><a href="/#how">How it works</a></nav></div></header><main class="wrap narrow">${body}</main></body></html>`;

export const messagePage = (title, text) => layout(`${esc(title)} · ProofMatch`, '', `<h1 class="h">${esc(title)}</h1><p class="lead">${esc(text)}</p><p style="margin-top:2em"><a href="/">Go to ProofMatch</a></p>`);

export const WALLETS = `<section id="wallets" class="card" tabindex="-1" hidden>
  <h2 class="card-t">Choose your wallet</h2>
  <div class="stack">
    <button class="wallet" type="button" data-wallet="varial"><span>Varial<small>Browser extension, formerly Freighter</small></span></button>
    <button class="wallet" type="button" data-wallet="albedo"><span>Albedo<small>Works on phones, nothing to install</small></span></button>
    <button class="wallet" type="button" data-wallet="test"><span>Use a test wallet<small>We make one in this browser and fill it with test XLM</small></span></button>
  </div></section>
<button class="share" id="albedo-sign" type="button" hidden>Continue to sign</button>
<p id="status" class="status" role="status"></p>`;

export function dealPage({ code, terms, deal, now, contract, origin }) {
  const when = (s) => `${new Date(s * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
  const v = dealView({ terms, deal, now, when });
  const html = v.html.replaceAll('<button ', '<button disabled '); // until deal.js is there to answer a press
  const preview = `${v.title} for “${terms.note}”`, about = 'Open the link for the live status. Test money on Stellar testnet.';
  return layout(`${esc(v.title)} · ProofMatch`,
    `<meta property="og:type" content="website"><meta property="og:title" content="${esc(preview)}"><meta property="og:description" content="${about}"><meta property="og:image" content="${esc(origin)}/og.png"><meta name="twitter:card" content="summary_large_image">`,
    `<div id="deal" aria-live="polite" data-code="${esc(code)}" data-worker="${esc(terms.worker)}" data-amount="${terms.amount}" data-period="${terms.period}" data-note="${esc(terms.note)}" data-deal="${esc(JSON.stringify(deal))}" data-now="${now}">${html}</div>
    ${WALLETS}
    <section id="refused" class="card refused" tabindex="-1" hidden><p class="no-tag">✕ Refused</p><h2 class="h">The money didn’t move.</h2>
      <p class="p">Your attempt reached Stellar and the contract rejected it. That refusal is now on the public record: <a id="refused-tx" target="_blank" rel="noopener">see it for yourself</a>.</p></section>
    <details class="card" style="margin-top:16px"><summary>How this works, and what it can’t do</summary>
      <ul class="checks"><li>A smart contract holds the money. It has no owner, no fee and no way to be changed, so not even ProofMatch can move it.</li>
      <li>There is no judge. If the client objects and nobody gives way, the money stays locked for good.</li>
      <li>If either side loses their wallet key, nobody can recover it for them.</li>
      <li>The deal is public: the amount, the job and both wallets can be seen on Stellar.</li>
      <li>Nothing here has been audited, so it runs on test money only. </li></ul>
      <dl><dt>Contract</dt><dd><a href="https://stellar.expert/explorer/testnet/contract/${esc(contract)}"><code>${esc(contract)}</code></a></dd><dt>Amount</dt><dd>${esc(fmt(terms.amount))} XLM</dd></dl></details>
    <p style="margin:2em 0"><a href="/app">Make your own link</a></p><script type="module" src="/deal.js"></script>`, v.at);
}
