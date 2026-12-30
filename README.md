# proofmatch-app

[![ci](https://github.com/ProofMatch/proofmatch-app/actions/workflows/ci.yml/badge.svg)](https://github.com/ProofMatch/proofmatch-app/actions/workflows/ci.yml)

Get your pay locked before you start work. You send your client a link, they lock the money in it, and the same link turns green. They can't take it back, and neither can we.

Runs on Stellar **testnet** with test money. Not audited. The contract is in [proofmatch-contracts](https://github.com/ProofMatch/proofmatch-contracts).

## Run it

Needs Node 22+. The server holds no key and no database.

```
npm install
PROOFMATCH_CONTRACT=CBRTFKNLHKJN6EBDC353IHZ3SBL3UBRD6UV3D4APRD34BKLOGTBYU3BL npm start   # http://localhost:3000
```

To see both sides alone: make a link with a test wallet, open it, and press "Lock as the client".

| Variable | |
|---|---|
| `PROOFMATCH_CONTRACT` | Required. |
| `PUBLIC_ORIGIN` | The site's address, used in link previews. On Vercel it is detected. |
| `TRUST_PROXY=1` | Set only behind a proxy that overwrites `X-Forwarded-For` (Vercel does). |
| `STELLAR_RPC_URL`, `PORT` | Optional. |

## Check it

```
npm run check            # tests, pages in a real browser with Stellar stubbed, stale-bundle check, audit
npm run check -- live    # also runs three real deals on testnet, about three minutes
```

Both need a browser: `npx playwright install chromium`, or `CHANNEL=chrome` to use installed Chrome. `BASE_URL=https://...` with `npm run e2e` tests a deployed site.

After editing `web/`, `app/amount.js` or `app/view.js`, run `npm run bundle` and commit `app/public/*.js`.

## What green means

| Claim | What backs it |
|---|---|
| The money is there and the client can't take it back | The contract. It has no function that lets them, no owner and no upgrade |
| It can only go to the worker, or back if the worker chooses | The contract. The worker's address is part of the terms |
| These are the terms that were agreed | The link carries them, and the contract stores money under their hash. A changed link finds nothing |
| It is locked for *you* | The page fills with green only when a wallet you used in this browser is the one being paid. A lookalike link stays grey |
| The page tells the truth | **Trust in this site.** Anyone can check the contract directly |
| The worker will be paid | **Not guaranteed.** If the client freezes it before the deadline, it stays there until one side gives way. There is no judge |

How it fits together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Deploying: [docs/DEPLOY.md](docs/DEPLOY.md).
