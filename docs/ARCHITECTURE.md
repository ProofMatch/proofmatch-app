# ProofMatch architecture

ProofMatch lets someone show that a Stellar account holds at least X XLM, without revealing the balance or the account to whoever checks the claim. It is made of three repositories:

| Repo | Contents | Depends on |
|---|---|---|
| [proofmatch-circuits](https://github.com/ProofMatch/proofmatch-circuits) | Circom circuit, Groth16 (BLS12-381) proving key and verifying key, and the script that converts both into Soroban's byte layout | — |
| [proofmatch-contracts](https://github.com/ProofMatch/proofmatch-contracts) | One Soroban contract that verifies a proof and stores the commitment | Verifying key from circuits, fixed at deploy |
| [proofmatch-app](https://github.com/ProofMatch/proofmatch-app) | Node handler (Vercel function or local server), landing page and share page | Proving artifacts vendored from circuits; contract id |

## Request flow

```mermaid
sequenceDiagram
  actor U as User
  participant A as App (Node)
  participant H as Horizon
  participant C as ProofMatch contract (Soroban)
  actor V as Viewer
  U->>A: POST /api/prove-from-account {accountId, threshold}
  A->>H: GET /accounts/:id
  H-->>A: native balance (kept in memory only)
  alt balance < threshold
    A-->>U: {verified:false, reason:"below_threshold"} (no proof can exist)
  else
    A->>A: Groth16 prove: balance ≥ threshold, both < 2^64
    A->>C: verify_and_store(attester, proof, threshold, "XLM"), signed by attester
    C->>C: public signals = [1, threshold]; pairing check against the fixed VK
    C-->>A: id = sha256(proof)
    A-->>U: {verified:true, id, url:/v/:id, txHash}
  end
  V->>A: GET /v/:id
  A->>C: get(id), simulated read
  C-->>A: {threshold, asset, attester, stored_at} or none
  A-->>V: share page
```

## What is stored where

| Data | Horizon | App | Chain | Share link |
|---|---|---|---|---|
| Account id | public | request memory only | no | no |
| Balance | public | request memory only, never logged | no | no |
| Threshold | — | logged | yes | yes |
| Attester address | — | env (as a secret key) | yes | yes |
| Proof | — | no | the transaction carries it | no |

The app's only log line on success is `proof stored id=… threshold=… tx=…`.

## Design decisions

- **One contract, not a verifier plus a registry.** If the registry were separate, anyone could anchor a commitment that was never verified. If the verifier took the key as an argument, it would accept a forged key. So the verifying key is fixed in `__constructor`, and storing only happens after a successful pairing check.
- **The contract builds the public signals itself.** It builds `[1, threshold]` from the `threshold` argument. A proof made for ≥ 1,000 therefore fails when it's submitted as ≥ 100,000 (`proof_does_not_transfer_to_another_threshold`).
- **Proving happens on the server.** The balance comes from Horizon, which the server reads anyway, so proving in the browser would add no privacy against the server. It would only cost time on the user's device.
- **The stellar-sdk is used instead of the CLI.** Reads use `simulateTransaction`. Writes go through `prepareTransaction`, then sign, send and `pollTransaction`. All sends come from one source account, so they are serialized within an instance and retried on `txBadSeq` across instances.

## Trust model

| Claim | Enforced by | Notes |
|---|---|---|
| A witness with balance ≥ threshold exists | Groth16 + contract pairing check | Assumes an honest trusted setup |
| The balance came from Horizon for that account | **The attester (trusted)** | The circuit can't see where its input came from. The attester's address is shown on every proof |
| The person sharing the link controls the account | **Nothing yet** | ProofMatch/proofmatch-app#3 |
| The proving key can't forge proofs | **Single-party setup (trusted)** | ProofMatch/proofmatch-circuits#2 |
| A statement is stored once | **Not enforced** | Groth16 malleability: a re-randomized proof gets a new id. Pinned by a contract test; fix tracked in ProofMatch/proofmatch-contracts#4 |

## Abuse limits

- Proving: 5 requests per minute per IP. Share-page and proof reads: 60 per minute per IP. Bodies over 4 KB are rejected.
- On Vercel, `TRUST_PROXY=1` takes the client IP from `X-Forwarded-For`, which Vercel overwrites. A spoofing test against the live deployment confirmed it can't be bypassed that way. The limiter is in memory per instance, so the real ceiling is the limit times the number of warm instances.
- The worst case of abuse today is draining the testnet attester's XLM, which friendbot can refill.

## Tests

| Repo | What runs in CI |
|---|---|
| circuits | Proofs from the committed artifacts verify; balance < threshold, values ≥ 2^64 and a relabelled threshold are all rejected |
| contracts | A valid proof is stored; tampered and relabelled proofs are rejected; duplicate and unknown ids are handled; malleability is pinned; fmt check; wasm release build |
| app | Every request path with Horizon, RPC and the prover stubbed: input validation, below-threshold, the response never contains the balance or account, rate limit, spoofed `X-Forwarded-For` ignored, 413, bare 500s, share-page HTML escaping. Also ScVal encoding and exact stroop conversion |
