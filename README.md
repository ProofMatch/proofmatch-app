# proofmatch-app

[![ci](https://github.com/ProofMatch/proofmatch-app/actions/workflows/ci.yml/badge.svg)](https://github.com/ProofMatch/proofmatch-app/actions/workflows/ci.yml)

Get a link that proves your Stellar wallet holds at least X XLM. The link never shows your balance or your account.

**Live demo (testnet):** https://proofmatch-app.vercel.app. Not audited.

Part of the ProofMatch trio: [proofmatch-circuits](https://github.com/ProofMatch/proofmatch-circuits) → [proofmatch-contracts](https://github.com/ProofMatch/proofmatch-contracts) → [proofmatch-app](https://github.com/ProofMatch/proofmatch-app). Request flow and trust model: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

1. Sign in with a wallet (Varial, formerly Freighter; Albedo; or a throwaway test wallet made in the browser).
2. Pick an amount, and name who the proof is for.
3. Share the link. Anyone can open it without signing in.

## Run it

Needs Node 22+ and the [stellar CLI](https://developers.stellar.org/docs/tools/cli) (only for keys and deploys).

The contract accepts proofs from one attester, so you need your own copy of it, deployed for your key. Follow [proofmatch-contracts](https://github.com/ProofMatch/proofmatch-contracts#build-test-deploy) with `--attester $(stellar keys address proofmatch-deployer)`.

```
npm install
stellar keys generate proofmatch-deployer --network testnet --fund
export PROOFMATCH_SECRET=$(stellar keys secret proofmatch-deployer)
export PROOFMATCH_CONTRACT=<your contract id>
npm start        # http://localhost:3000
```

| Variable | |
|---|---|
| `PROOFMATCH_SECRET` | Required. The attester's secret key. It signs and pays for each proof, and session cookies are derived from it. The contract must be deployed with this key's address as `--attester`. |
| `PROOFMATCH_CONTRACT` | Required. |
| `PROOFMATCH_LEGACY_CONTRACT` | Optional. An older contract whose links should still open. Only proofs from the same attester are shown. |
| `PUBLIC_ORIGIN` | The site's address, such as `https://example.com`. Wallets show it when signing. On Vercel it is detected. |
| `TRUST_PROXY=1` | Set only behind a proxy that overwrites `X-Forwarded-For` (Vercel does). |
| `PROOFMATCH_NETWORK`, `STELLAR_RPC_URL`, `HORIZON_URL`, `PORT` | Optional. |

## Check it

```
npm run check            # tests, UI in a real browser with Stellar stubbed, stale-bundle check, audit (in parallel)
npm run check -- live    # also drives a real browser through the whole flow on testnet
```

Both need a browser: `npx playwright install chromium`, or `CHANNEL=chrome` to use installed Chrome. The live run also needs the variables above. `BASE_URL=https://...` tests a deployed site.

After editing `web/` or `app/amount.js`, run `npm run bundle` and commit `app/public/*.js`.

To deploy or roll back, see [docs/DEPLOY.md](docs/DEPLOY.md).

## What a link proves

| Claim | What backs it |
|---|---|
| The balance was at or above the amount | A Groth16 proof, checked by the contract for exactly that amount |
| The maker controls the wallet | A signed SEP-10 challenge, checked by the server. Multisig accounts need enough weight to make payments |
| The balance is the account's real balance | **Trust in the server** (the attester) to read Horizon honestly |
| ProofMatch issued it | The contract stores proofs only from its pinned attester, and the share page rejects any other |
| The person sending you the link made it | **Nothing.** That is why links carry a "Made for" note: check that it names you |
| The money is still there | **Nothing.** A proof covers one moment and locks no funds |

The Groth16 setup was run by one party, who could forge proofs. That is fine for testnet and rules out mainnet until there is a multi-party ceremony.

**Privacy.** The server reads the balance and account to make a proof, and never logs, stores or returns the balance. There is no database, so nothing on the server links an account to its proofs. The "Your proofs" list lives in the browser. The amount, time and note are public on-chain.

## Layout

- `circuits/`: proving artifacts vendored from proofmatch-circuits. If you regenerate them there, redeploy the contract too.
- `app/`: request handler (plain `node:http`), sign-in, pages. `api/index.js` exports the same handler for Vercel.
- `public/`: the only folder Vercel serves directly. Without it, Vercel would publish the source tree. Pages are served by the handler.
- `web/`: browser source, bundled into `app/public/`.

## API

- `POST /api/auth/challenge` `{account}` → `{xdr, passphrase}`, then `POST /api/auth/verify` `{xdr}` (signed) → session cookie. `POST /api/auth/logout` `{}`.
- `POST /api/proofs` `{threshold, note?}` (needs a session) → `{verified, id, url, txHash, …}` or `{verified: false, reason: "below_threshold"}`
- `GET /api/proof/:id`, `GET /api/session`, `GET /api/health` (503 when the contract is unreachable or pinned to another attester; `fees: "low"` when the attester is running out of XLM)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems through [SECURITY.md](SECURITY.md). MIT licence.
