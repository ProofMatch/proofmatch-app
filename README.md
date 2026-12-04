# proofmatch-app

Prove a Stellar account holds at least X XLM. The share link shows only the threshold: no balance, no account.

Part of the ProofMatch trio: [proofmatch-circuits](https://github.com/silky50882748y/proofmatch-circuits) → [proofmatch-contracts](https://github.com/silky50882748y/proofmatch-contracts) → [proofmatch-app](https://github.com/silky50882748y/proofmatch-app).

Flow: Horizon balance → Groth16 proof (snarkjs) → `verify_and_store` on the ProofMatch contract → `/v/:id`.

## Run

```
npm install
stellar keys generate proofmatch-deployer --network testnet --fund
PROOFMATCH_CONTRACT=CBZYYGO2HUJJZSMQSXJLQ7N7S5NIQ34K7RSW3NXIG44KJWNLTX6JMUUB npm start   # http://localhost:3000
```

The live testnet contract above has `circuits/`' verifying key fixed in it, so anyone can use it as the attester with their own funded key. Environment variables: `PROOFMATCH_SOURCE` (stellar CLI identity name, default `proofmatch-deployer`), `PROOFMATCH_NETWORK`, `HORIZON_URL`, `PORT`, `TRUST_PROXY=1` (only when running behind a proxy). Requires Node 22+ and the `stellar` CLI.

`circuits/` is vendored from proofmatch-circuits. If you regenerate it there, you must also redeploy the contract.

## API

- `POST /api/prove-from-account` with `{accountId, threshold}` → `{verified, id, url, txHash}`, or `{verified:false, reason:"below_threshold"}`
- `GET /api/proof/:id`, `GET /v/:id`, `GET /api/health`

## What's real vs. not

**Real:** the Groth16 proofs are verified on-chain in real testnet transactions. Balances are read live from Horizon. The balance is never logged, stored or returned. Sends are serialized so they don't race the source account's sequence number. Requests are rate-limited per IP, with a cap on how many IPs are tracked.

**Not enforced by cryptography:**
- The circuit can't see where the balance came from. You trust the server, which is the `attester` shown on every proof.
- Nothing proves the person sharing a link controls the wallet.
- The trusted setup was run by a single party.
