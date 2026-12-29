// Server-rendered pages. Every dynamic value goes through esc().
import { fmt } from './amount.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const LOGO = `<a href="/" class="logo" aria-label="ProofMatch home"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" fill="#f0f0f2"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#111113" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span><b>PROOF</b>MATCH</span></a>`;

const layout = (title, head, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#111113"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${title}</title><meta name="robots" content="noindex">${head}<link rel="stylesheet" href="/site.css"></head>
<body class="glow"><header class="wrap bar"><div class="in">${LOGO}<nav><a href="/#how">How it works</a></nav></div></header><main class="wrap narrow">${body}</main></body></html>`;

export const messagePage = (title, text) => layout(`${esc(title)} · ProofMatch`, '', `<h1 class="h">${esc(title)}</h1><p class="lead">${esc(text)}</p><p style="margin-top:2em"><a href="/">Go to ProofMatch</a></p>`);

export function sharePage({ id, c, contract, network, origin }) {
  const amount = `${esc(fmt(c.threshold))} ${esc(c.asset)}`;
  const when = new Date(Number(c.stored_at) * 1000);
  const date = esc(when.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
  const hour = esc(when.toISOString().slice(11, 13)) + ':00 UTC'; // hour only: an exact time could be matched to a person
  const testnet = network !== 'mainnet';
  const description = `Checked on Stellar ${network} on ${date}. The balance and the account stay private.`;
  return layout(`Holds at least ${amount} · ProofMatch`,
    `<meta name="description" content="${description}"><meta property="og:type" content="website"><meta property="og:title" content="Verified: held at least ${amount}"><meta property="og:description" content="${description}"><meta property="og:image" content="${esc(origin)}/og.png"><meta name="twitter:card" content="summary_large_image">`,
    `<article class="card proof">
      <p class="ok-tag">✓ Verified on-chain</p>
      <h1 class="h">Held at least ${amount}</h1>
      <p class="lead">on ${date}, ${hour}</p>
      ${testnet ? '<p class="test-tag">Testnet: this is test money with no real value.</p>' : ''}
      <dl>
        <dt>Made for</dt><dd>${c.note ? `“${esc(c.note)}” <span class="muted">(written by the holder)</span>` : '<span class="muted">Nobody named. Anyone could pass this link along as their own.</span>'}</dd>
        <dt>Wallet control</dt><dd>${c.wallet_verified ? 'The holder signed in with the wallet that holds the funds.' : 'Not checked. This proof was made before wallet sign-in existed.'}</dd>
        <dt>Balance and account</dt><dd>Private. ProofMatch does not publish them.</dd>
      </dl>
    </article>
    <section class="card" style="margin-top:16px"><h2 class="card-t">Before you rely on this</h2>
      <ul class="checks">
        <li>It describes one moment. The funds may have moved since.</li>
        <li>${c.note ? 'Check that “Made for” matches your deal. If it does not, the link may be copied from someone else.' : 'Ask the sender for a new proof with your name or deal in “Made for”.'}</li>
        <li>It does not lock any funds. They may be borrowed, and Stellar may be holding part of them in reserve.</li>
      </ul></section>
    <details class="card" style="margin-top:16px"><summary>Technical details</summary>
      <p class="p">A Groth16 zero-knowledge proof that the balance is at or above the threshold was checked by a smart contract on Stellar. The proof cannot show where the balance came from: you trust the ProofMatch server (the attester below) to have read it from Stellar${c.wallet_verified ? ' and to have checked the wallet signature' : ''}. The proof system’s setup was run by one party, and nothing here has been audited.</p>
      <dl><dt>Proof id</dt><dd><code>${esc(id)}</code></dd><dt>Attester</dt><dd><code>${esc(c.attester)}</code></dd>
      ${c.wallet_verified ? `<dt>Contract</dt><dd><a href="https://stellar.expert/explorer/${testnet ? 'testnet' : 'public'}/contract/${esc(contract)}"><code>${esc(contract)}</code></a></dd>` : ''}</dl></details>
    <p style="margin:2em 0"><button class="share" id="share" type="button" hidden>Copy link</button> <a href="/app">Make your own proof</a></p><script src="/share.js" defer></script>`);
}
