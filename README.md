# proofmatch-app

[![ci](https://github.com/ProofMatch/proofmatch-app/actions/workflows/ci.yml/badge.svg)](https://github.com/ProofMatch/proofmatch-app/actions/workflows/ci.yml)

**Never work an unpaid week.** A freelancer splits a job into small steps and sends the client one link. The client says yes once. Each step is funded before work on it starts, and the freelancer's page says one word: **Work**, **Wait** or **Stop work**.

It's for freelancers and clients who found each other directly, with no marketplace between them. The client gets to try someone new for the price of one step.

Runs on Stellar **testnet** with test money. Not audited. The contract is in [proofmatch-contracts](https://github.com/ProofMatch/proofmatch-contracts).

## How to run

Needs Node 22+. The server holds no key and no database.

```
npm install
PROOFMATCH_CONTRACT=CCMZATUG7WYEAIPYDRL4LH7CSQ34ZVA2MPSZA74TFIYNXSN3IZ6XXS4I npm start   # http://localhost:3000
```

To see both sides alone, in about a minute:

1. Open `/app`, set 100 XLM, 3 steps, and the "2 min" answer time. Press **Get my link** and choose **Just trying it out**.
2. Press **Trying it alone? Play the client** and start the job. The page turns green.
3. Press **Hand over step 1**. Step 2 funds itself, and only the worker signed.
4. Switch to **client** at the top and approve, object or stop. Or do nothing for two minutes and collect as the worker.

| Variable | |
|---|---|
| `PROOFMATCH_CONTRACT` | Required. |
| `PUBLIC_ORIGIN` | The site's address, used in link previews. On Vercel it is detected. |
| `TRUST_PROXY=1` | Set only behind a proxy that overwrites `X-Forwarded-For` (Vercel does). |
| `STELLAR_RPC_URL`, `PORT` | Optional. |

## The rules

| | What happens |
|---|---|
| Work is handed over | The next step is drawn from the client's wallet in the same transaction |
| Client approves | The step is paid at once |
| Client says nothing | The step is paid at the deadline, but **silence never buys more**: nothing new is funded until they return |
| Client objects | Nothing new is funded. If the two don't agree by the deadline, that step is split in half |
| Client stops | The worker gets one period to hand over the step already funded, or it goes back |
| Worker leaves | Everything held goes back |

At most two steps are ever held. On a 1,000 XLM job in ten steps, a worker who stops when told to, or a client who objects in time, can lose at most 100. A client who never answers can lose 200.

## Check it

```
npm run check            # tests, pages in a real browser with Stellar stubbed, stale-bundle check, audit
npm run check -- live    # also runs three real jobs on testnet, about three minutes
```

Both need a browser: `npx playwright install chromium`, or `CHANNEL=chrome` to use installed Chrome. `BASE_URL=https://...` with `npm run e2e` tests a deployed site.

After editing `web/`, `app/amount.js` or `app/view.js`, run `npm run bundle` and commit `app/public/*.js`.

## What green means

| Claim | What backs it |
|---|---|
| The money for this step is there | The contract holds it. It has no owner, no fee and no upgrade |
| These are the terms that were agreed | The link carries them, and the contract stores the job under their hash. A changed link finds nothing |
| It is for *you* | The page turns green only when a wallet you used in this browser is the one being paid |
| The page tells the truth | **Trust in this site.** Anyone can check the contract directly |
| The next step will be funded | **Not guaranteed.** It comes from the client's wallet when it's due. If it can't, the page says so before you start |
| You'll be paid in full | **Not guaranteed.** If the client objects and you can't agree, you get half of that step |

## What it can't do yet

- Test XLM only. Real use needs a stable currency; the contract takes any Stellar token, chosen when it is deployed.
- It suits work that can be handed over in pieces, not one big reveal at the end.
- The hand-over itself (files, links) happens wherever the two already talk. The contract records that it happened, not what was sent.
- A client needs a Stellar wallet. Paying by card is not built.

How it fits together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Deploying: [docs/DEPLOY.md](docs/DEPLOY.md).
